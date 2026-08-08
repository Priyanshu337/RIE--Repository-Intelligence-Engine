/**
 * TypeScript/JavaScript per-file analysis: tree-sitter parse (stage ④) +
 * fact extraction (stages ⑤–⑥ collapsed for the M1 walking skeleton — a
 * separate normalized-AST stage arrives with the second language family).
 * Fail-soft: syntax errors yield a partial parse + RIE1301, never a throw
 * (docs/06-Pipeline/ParserArchitecture.md §Error handling).
 */
import type {
  CallFact,
  Diagnostic,
  FileFacts,
  HeritageFact,
  ImportBinding,
  ImportFact,
  LanguageAnalyzer,
  ReExportFact,
  ReferenceFact,
  Span,
  SymbolFact,
  SymbolKind,
  SymbolVisibility,
} from "@ri-engine/rie-contracts";
import Parser from "tree-sitter";
import JS from "tree-sitter-javascript";
import TS from "tree-sitter-typescript";
import { chunkedParseInput } from "./parse-input.js";

type SyntaxNode = Parser.SyntaxNode;

export type TsLanguageId = "typescript" | "javascript";

function span(node: SyntaxNode): Span {
  return {
    startLine: node.startPosition.row + 1,
    startCol: node.startPosition.column + 1,
    endLine: node.endPosition.row + 1,
    endCol: node.endPosition.column + 1,
  };
}

function countLines(source: string): number {
  if (source === "") return 0;
  const lines = source.split("\n").length;
  return source.endsWith("\n") ? lines - 1 : lines;
}

/** The declaration header without its body, whitespace-collapsed. */
function signatureOf(node: SyntaxNode, source: string): string {
  const body = node.childForFieldName("body");
  const end = body ? body.startIndex : node.endIndex;
  return source.slice(node.startIndex, end).replace(/\s+/g, " ").replace(/;$/, "").trim();
}

/** cap doc text so FTS/token size stays bounded (F1 field report) */
const DOC_MAX_LEN = 200;

/** Climb wrapper statements so leading comments attach at the right level. */
function statementAnchor(node: SyntaxNode): SyntaxNode {
  let cur = node;
  while (
    cur.parent &&
    (cur.parent.type === "export_statement" ||
      cur.parent.type === "lexical_declaration" ||
      cur.parent.type === "variable_declaration")
  ) {
    cur = cur.parent;
  }
  return cur;
}

/** Strip comment markers, collapse whitespace, and bound the length. */
function cleanDoc(raw: string): string | undefined {
  const text = raw
    .replace(/^\/\*\*?/, "")
    .replace(/\*\/\s*$/, "")
    .split("\n")
    .map((line) => line.replace(/^\s*\*+\/?/, "").replace(/^\s*\/\/+/, "").trim())
    .filter((line) => line.length > 0)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (text === "") return undefined;
  return text.length > DOC_MAX_LEN ? `${text.slice(0, DOC_MAX_LEN)}…` : text;
}

/**
 * The doc comment immediately above a declaration: a single JSDoc block, or a
 * run of adjacent `//` lines. Attaches at the statement level (above the
 * `export` wrapper), and only when directly adjacent (no >1-line gap).
 */
function leadingDoc(node: SyntaxNode): string | undefined {
  const anchor = statementAnchor(node);
  const parts: string[] = [];
  let boundaryRow = anchor.startPosition.row;
  let cur: SyntaxNode = anchor;
  while (true) {
    const prev = cur.previousNamedSibling;
    if (!prev || prev.type !== "comment") break;
    if (boundaryRow - prev.endPosition.row > 1) break;
    parts.unshift(prev.text);
    boundaryRow = prev.startPosition.row;
    cur = prev;
  }
  if (parts.length === 0) return undefined;
  return cleanDoc(parts.join("\n"));
}

function stringLiteralValue(node: SyntaxNode | null): string | undefined {
  if (!node) return undefined;
  const fragment = node.namedChildren.find((c) => c.type === "string_fragment");
  if (fragment) return fragment.text;
  if (node.type === "string") return ""; // empty string literal
  return undefined;
}

interface Collector {
  source: string;
  symbols: SymbolFact[];
  imports: ImportFact[];
  reExports: ReExportFact[];
  calls: CallFact[];
  heritage: HeritageFact[];
  references: ReferenceFact[];
  /** names exported via a bare `export { name }` clause, applied in a post-pass */
  exportedNames: Set<string>;
}

/** [line, col] tuple order for span containment. */
function spanContains(outer: Span, inner: Span): boolean {
  const startsBefore =
    outer.startLine < inner.startLine ||
    (outer.startLine === inner.startLine && outer.startCol <= inner.startCol);
  const endsAfter =
    outer.endLine > inner.endLine ||
    (outer.endLine === inner.endLine && outer.endCol >= inner.endCol);
  return startsBefore && endsAfter;
}

function spanSize(s: Span): number {
  return (s.endLine - s.startLine) * 10_000 + (s.endCol - s.startCol);
}

/** qualifiedName of the innermost declared symbol containing `site`, if any. */
function enclosingSymbol(ctx: Collector, site: Span): string | undefined {
  let best: SymbolFact | undefined;
  for (const symbol of ctx.symbols) {
    if (!spanContains(symbol.span, site)) continue;
    if (best === undefined || spanSize(symbol.span) < spanSize(best.span)) best = symbol;
  }
  return best?.qualifiedName;
}

function addSymbol(
  ctx: Collector,
  node: SyntaxNode,
  name: string,
  kind: SymbolKind,
  opts: {
    exported: boolean;
    memberOf?: string;
    visibility?: SymbolVisibility;
    signature?: boolean;
  },
): void {
  const qualifiedName = opts.memberOf ? `${opts.memberOf}.${name}` : name;
  const docComment = leadingDoc(node);
  ctx.symbols.push({
    name,
    qualifiedName,
    kind,
    visibility: opts.visibility ?? (opts.exported ? "public" : "internal"),
    exported: opts.exported,
    span: span(node),
    ...(opts.signature ? { signature: signatureOf(node, ctx.source) } : {}),
    ...(docComment !== undefined ? { docComment } : {}),
    ...(opts.memberOf !== undefined ? { memberOf: opts.memberOf } : {}),
  });
}

function memberVisibility(node: SyntaxNode): SymbolVisibility {
  const modifier = node.children.find((c) => c.type === "accessibility_modifier");
  return (modifier?.text as SymbolVisibility | undefined) ?? "public";
}

// Members are reachable through their parent symbol — they are never module
// exports themselves, regardless of the parent declaration's export status.
function collectClassMembers(ctx: Collector, body: SyntaxNode, parent: string): void {
  for (const member of body.namedChildren) {
    const nameNode = member.childForFieldName("name");
    if (!nameNode) continue;
    const name = nameNode.text;
    const visibility = memberVisibility(member);

    switch (member.type) {
      case "method_definition": {
        let kind: SymbolKind = "method";
        if (name === "constructor") kind = "constructor";
        else if (member.children.some((c) => c.type === "get")) kind = "getter";
        else if (member.children.some((c) => c.type === "set")) kind = "setter";
        addSymbol(ctx, member, name, kind, {
          exported: false,
          memberOf: parent,
          visibility,
          signature: true,
        });
        break;
      }
      case "abstract_method_signature":
      case "method_signature":
        addSymbol(ctx, member, name, "method", {
          exported: false,
          memberOf: parent,
          visibility,
          signature: true,
        });
        break;
      case "public_field_definition":
      case "field_definition":
        addSymbol(ctx, member, name, "field", { exported: false, memberOf: parent, visibility });
        break;
      default:
        break;
    }
  }
}

function collectInterfaceMembers(ctx: Collector, body: SyntaxNode, parent: string): void {
  for (const member of body.namedChildren) {
    const nameNode = member.childForFieldName("name");
    if (!nameNode) continue;
    if (member.type === "property_signature") {
      addSymbol(ctx, member, nameNode.text, "property", {
        exported: false,
        memberOf: parent,
        visibility: "public",
      });
    } else if (member.type === "method_signature") {
      addSymbol(ctx, member, nameNode.text, "method", {
        exported: false,
        memberOf: parent,
        visibility: "public",
        signature: true,
      });
    }
  }
}

function collectEnumMembers(ctx: Collector, body: SyntaxNode, parent: string): void {
  for (const member of body.namedChildren) {
    if (member.type === "property_identifier") {
      addSymbol(ctx, member, member.text, "enumMember", {
        exported: false,
        memberOf: parent,
        visibility: "public",
      });
    } else if (member.type === "enum_assignment") {
      const nameNode = member.childForFieldName("name");
      if (nameNode) {
        addSymbol(ctx, member, nameNode.text, "enumMember", {
          exported: false,
          memberOf: parent,
          visibility: "public",
        });
      }
    }
  }
}

function collectDeclaration(ctx: Collector, node: SyntaxNode, exported: boolean): void {
  switch (node.type) {
    case "function_declaration":
    case "function_signature":
    case "generator_function_declaration": {
      const name = node.childForFieldName("name")?.text;
      if (name) addSymbol(ctx, node, name, "function", { exported, signature: true });
      break;
    }
    case "class_declaration":
    case "abstract_class_declaration": {
      const name = node.childForFieldName("name")?.text;
      if (!name) break;
      addSymbol(ctx, node, name, "class", { exported });
      collectClassHeritage(ctx, node, name);
      const body = node.childForFieldName("body");
      if (body) collectClassMembers(ctx, body, name);
      break;
    }
    case "interface_declaration": {
      const name = node.childForFieldName("name")?.text;
      if (!name) break;
      addSymbol(ctx, node, name, "interface", { exported });
      collectInterfaceHeritage(ctx, node, name);
      const body = node.childForFieldName("body");
      if (body) collectInterfaceMembers(ctx, body, name);
      break;
    }
    case "type_alias_declaration": {
      const name = node.childForFieldName("name")?.text;
      if (name) addSymbol(ctx, node, name, "typeAlias", { exported });
      break;
    }
    case "enum_declaration": {
      const name = node.childForFieldName("name")?.text;
      if (!name) break;
      addSymbol(ctx, node, name, "enum", { exported });
      const body = node.childForFieldName("body");
      if (body) collectEnumMembers(ctx, body, name);
      break;
    }
    case "lexical_declaration":
    case "variable_declaration": {
      const isConst = node.children.some((c) => c.type === "const");
      for (const declarator of node.namedChildren) {
        if (declarator.type !== "variable_declarator") continue;
        const nameNode = declarator.childForFieldName("name");
        // destructuring patterns are M2 territory; plain identifiers only
        if (nameNode?.type === "identifier") {
          addSymbol(ctx, declarator, nameNode.text, isConst ? "constant" : "variable", {
            exported,
          });
        }
      }
      break;
    }
    case "expression_statement": {
      const module_ = node.namedChildren.find(
        (c) => c.type === "internal_module" || c.type === "module",
      );
      const name = module_?.childForFieldName("name")?.text;
      if (module_ && name) addSymbol(ctx, module_, name, "namespace", { exported });
      break;
    }
    default:
      break;
  }
}

function importBindings(clause: SyntaxNode): ImportBinding[] {
  const bindings: ImportBinding[] = [];
  for (const child of clause.namedChildren) {
    if (child.type === "identifier") {
      bindings.push({ local: child.text, imported: "default" });
    } else if (child.type === "namespace_import") {
      const name = child.namedChildren.find((c) => c.type === "identifier");
      if (name) bindings.push({ local: name.text, imported: "*" });
    } else if (child.type === "named_imports") {
      for (const spec of child.namedChildren) {
        if (spec.type !== "import_specifier") continue;
        const name = spec.childForFieldName("name")?.text;
        const alias = spec.childForFieldName("alias")?.text;
        if (name) bindings.push({ local: alias ?? name, imported: name });
      }
    }
  }
  return bindings;
}

function collectImport(ctx: Collector, node: SyntaxNode): void {
  const specifier = stringLiteralValue(node.childForFieldName("source"));
  if (specifier === undefined) return;

  const clause = node.namedChildren.find((c) => c.type === "import_clause");
  let importKind: ImportFact["importKind"];
  if (!clause) {
    importKind = "sideEffect";
  } else if (
    node.children.some((c) => c.type === "type") ||
    clause.children.some((c) => c.type === "type")
  ) {
    importKind = "typeOnly";
  } else if (clause.namedChildren.some((c) => c.type === "identifier")) {
    importKind = "default";
  } else if (clause.namedChildren.some((c) => c.type === "namespace_import")) {
    importKind = "namespace";
  } else {
    importKind = "named";
  }
  const bindings = clause ? importBindings(clause) : [];
  ctx.imports.push({
    specifier,
    importKind,
    span: span(node),
    ...(bindings.length > 0 ? { bindings } : {}),
  });
}

function collectExport(ctx: Collector, node: SyntaxNode): void {
  const source = node.childForFieldName("source");
  if (source) {
    // `export ... from "spec"` — a re-export, linked cross-file in M2+
    const specifier = stringLiteralValue(source);
    if (specifier === undefined) return;
    const clause = node.namedChildren.find((c) => c.type === "export_clause");
    const names = clause?.namedChildren
      .filter((c) => c.type === "export_specifier")
      .map((c) => c.childForFieldName("name")?.text)
      .filter((n): n is string => n !== undefined);
    ctx.reExports.push({
      specifier,
      ...(names !== undefined && names.length > 0 ? { names } : {}),
      span: span(node),
    });
    return;
  }

  const declaration = node.childForFieldName("declaration");
  if (declaration) {
    collectDeclaration(ctx, declaration, true);
    return;
  }

  // bare `export { a, b }` — mark local declarations exported in a post-pass
  const clause = node.namedChildren.find((c) => c.type === "export_clause");
  for (const spec of clause?.namedChildren ?? []) {
    if (spec.type !== "export_specifier") continue;
    const name = spec.childForFieldName("name")?.text;
    if (name) ctx.exportedNames.add(name);
  }
}

/** class X extends A implements B, C — (class_heritage (extends_clause value:) (implements_clause type_identifier…)) */
function collectClassHeritage(ctx: Collector, classNode: SyntaxNode, symbol: string): void {
  const heritage = classNode.namedChildren.find((c) => c.type === "class_heritage");
  if (!heritage) return;
  for (const clause of heritage.namedChildren) {
    if (clause.type === "extends_clause") {
      const value = clause.childForFieldName("value") ?? clause.namedChildren[0];
      if (value) {
        ctx.heritage.push({ symbol, clause: "extends", target: value.text, span: span(value) });
      }
    } else if (clause.type === "implements_clause") {
      for (const target of clause.namedChildren) {
        ctx.heritage.push({
          symbol,
          clause: "implements",
          target: target.text,
          span: span(target),
        });
      }
    }
  }
  // the JS grammar puts `extends X` directly in class_heritage without an extends_clause
  if (
    heritage.namedChildren.length > 0 &&
    !heritage.namedChildren.some((c) => c.type.endsWith("_clause"))
  ) {
    const target = heritage.namedChildren[0];
    if (target) {
      ctx.heritage.push({ symbol, clause: "extends", target: target.text, span: span(target) });
    }
  }
}

/** interface X extends A, B — (extends_type_clause type: type: …) */
function collectInterfaceHeritage(ctx: Collector, interfaceNode: SyntaxNode, symbol: string): void {
  const clause = interfaceNode.namedChildren.find((c) => c.type === "extends_type_clause");
  if (!clause) return;
  for (const target of clause.namedChildren) {
    ctx.heritage.push({ symbol, clause: "extends", target: target.text, span: span(target) });
  }
}

/**
 * Call/new sites. Chained-receiver calls (`f().g()`) are skipped — the
 * receiver's type is unknowable without inference (M2 conservative policy;
 * EdgeTypes.md §No fabrication).
 */
function collectCallFacts(ctx: Collector, root: SyntaxNode): void {
  for (const call of root.descendantsOfType("call_expression")) {
    const fn = call.childForFieldName("function");
    if (!fn) continue;
    if (fn.type === "import" || fn.type === "super") continue; // dynamic imports & super() handled elsewhere / M3
    if (fn.descendantsOfType("call_expression").length > 0) continue; // chained receiver
    const callee = fn.text.replace(/\?\./g, ".").replace(/\s+/g, "");
    const site = span(call);
    const caller = enclosingSymbol(ctx, site);
    ctx.calls.push({
      ...(caller !== undefined ? { caller } : {}),
      callee,
      kind: "call",
      span: site,
    });
  }
  for (const expr of root.descendantsOfType("new_expression")) {
    const ctor = expr.childForFieldName("constructor");
    if (!ctor) continue;
    const callee = ctor.text.replace(/\?\./g, ".").replace(/\s+/g, "");
    const site = span(expr);
    const caller = enclosingSymbol(ctx, site);
    ctx.calls.push({
      ...(caller !== undefined ? { caller } : {}),
      callee,
      kind: "new",
      span: site,
    });
  }
}

/**
 * Non-call uses of import-bound names, in value and type positions, deduped
 * per (enclosing symbol, name). Import/export clauses, call callees, and
 * heritage targets are excluded — those are their own fact kinds.
 */
function collectReferenceFacts(ctx: Collector, root: SyntaxNode): void {
  const importedLocals = new Set(ctx.imports.flatMap((i) => i.bindings?.map((b) => b.local) ?? []));
  if (importedLocals.size === 0) return;

  const seen = new Set<string>();
  const candidates = [
    ...root.descendantsOfType("identifier"),
    ...root.descendantsOfType("type_identifier"),
  ];
  for (const node of candidates) {
    if (!importedLocals.has(node.text)) continue;
    if (isExcludedReferencePosition(node)) continue;
    const site = span(node);
    const context = enclosingSymbol(ctx, site);
    const key = JSON.stringify([context ?? null, node.text]);
    if (seen.has(key)) continue;
    seen.add(key);
    ctx.references.push({
      ...(context !== undefined ? { context } : {}),
      name: node.text,
      span: site,
    });
  }
}

function isExcludedReferencePosition(node: SyntaxNode): boolean {
  // a declaration of the same name shadows the import — not a use of it
  if (
    node.parent?.type === "variable_declarator" &&
    node.parent.childForFieldName("name") === node
  ) {
    return true;
  }
  for (let current: SyntaxNode | null = node; current; current = current.parent) {
    switch (current.type) {
      case "import_statement":
      case "export_clause":
      case "class_heritage":
      case "extends_type_clause":
        return true;
      case "call_expression": {
        const fn = current.childForFieldName("function");
        if (fn && fn.startIndex <= node.startIndex && node.endIndex <= fn.endIndex) return true;
        break;
      }
      case "new_expression": {
        const ctor = current.childForFieldName("constructor");
        if (ctor && ctor.startIndex <= node.startIndex && node.endIndex <= ctor.endIndex)
          return true;
        break;
      }
      default:
        break;
    }
  }
  return false;
}

function collectDynamicImports(ctx: Collector, root: SyntaxNode): void {
  for (const call of root.descendantsOfType("call_expression")) {
    const fn = call.childForFieldName("function");
    if (fn?.type !== "import") continue;
    const args = call.childForFieldName("arguments");
    const specifier = stringLiteralValue(args?.namedChildren[0] ?? null);
    if (specifier !== undefined) {
      ctx.imports.push({ specifier, importKind: "dynamic", span: span(call) });
    }
  }
}

/** Overload post-pass: same (qualifiedName, kind) duplicates get 1, 2, … in declaration order. */
function assignDisambiguators(symbols: SymbolFact[]): void {
  const seen = new Map<string, number>();
  for (const symbol of symbols) {
    const key = JSON.stringify([symbol.qualifiedName, symbol.kind]);
    const occurrence = seen.get(key) ?? 0;
    if (occurrence > 0) symbol.disambiguator = occurrence;
    seen.set(key, occurrence + 1);
  }
}

class TsAnalyzer implements LanguageAnalyzer {
  readonly #languageId: TsLanguageId;
  readonly #parser = new Parser();

  constructor(languageId: TsLanguageId) {
    this.#languageId = languageId;
  }

  #grammarFor(path: string): unknown {
    if (this.#languageId === "javascript") return JS;
    return path.endsWith(".tsx") ? TS.tsx : TS.typescript;
  }

  extractFacts(text: string, path: string): FileFacts {
    // biome-ignore lint/suspicious/noExplicitAny: tree-sitter grammar objects are untyped native bindings
    this.#parser.setLanguage(this.#grammarFor(path) as any);
    // chunked input, not the bare string — see parse-input.ts (>32KB sources)
    const tree = this.#parser.parse(chunkedParseInput(text));
    const root = tree.rootNode;

    const ctx: Collector = {
      source: text,
      symbols: [],
      imports: [],
      reExports: [],
      calls: [],
      heritage: [],
      references: [],
      exportedNames: new Set(),
    };

    for (const child of root.namedChildren) {
      if (child.type === "import_statement") collectImport(ctx, child);
      else if (child.type === "export_statement") collectExport(ctx, child);
      else collectDeclaration(ctx, child, false);
    }
    collectDynamicImports(ctx, root);
    // semantic passes run after declarations so sites can be attributed to symbols
    collectCallFacts(ctx, root);
    collectReferenceFacts(ctx, root);

    for (const symbol of ctx.symbols) {
      if (ctx.exportedNames.has(symbol.qualifiedName)) {
        symbol.exported = true;
        symbol.visibility = "public";
      }
    }
    assignDisambiguators(ctx.symbols);

    const diagnostics: Diagnostic[] = [];
    const hasError = root.hasError;
    if (hasError) {
      const firstError = root.descendantsOfType("ERROR")[0];
      diagnostics.push({
        code: "RIE1301",
        severity: "warning",
        message: `Partial parse: syntax error in ${path}`,
        file: path,
        ...(firstError ? { span: span(firstError) } : {}),
        hint: "The file was analyzed fail-soft; symbols after the error may be missing.",
      });
    }

    return {
      path,
      languageId: this.#languageId,
      parseStatus: hasError ? "partial" : "ok",
      loc: countLines(text),
      symbols: ctx.symbols,
      imports: ctx.imports,
      reExports: ctx.reExports,
      calls: ctx.calls,
      heritage: ctx.heritage,
      references: ctx.references,
      diagnostics,
    };
  }
}

export function createTsAnalyzer(languageId: TsLanguageId): LanguageAnalyzer {
  return new TsAnalyzer(languageId);
}
