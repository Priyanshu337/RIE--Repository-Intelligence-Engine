/**
 * Python per-file analysis over tree-sitter-python — the second language
 * family, proving the language-agnostic core (P5): same LanguageAnalyzer
 * contract, zero core changes. Python conventions map onto the shared
 * vocabulary: leading-underscore names are private/unexported; `self.`
 * receivers are normalized to the `this.` callee contract so the linker's
 * own-instance heuristics apply unchanged. References extraction is a
 * follow-up (facts array stays empty).
 */
import type {
  CallFact,
  Diagnostic,
  FileFacts,
  HeritageFact,
  ImportBinding,
  ImportFact,
  LanguageAnalyzer,
  Span,
  SymbolFact,
} from "@ri-engine/rie-contracts";
import Parser from "tree-sitter";
import Python from "tree-sitter-python";
import { chunkedParseInput } from "./parse-input.js";

type SyntaxNode = Parser.SyntaxNode;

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

function isPublic(name: string): boolean {
  return !name.startsWith("_");
}

interface Collector {
  source: string;
  symbols: SymbolFact[];
  imports: ImportFact[];
  calls: CallFact[];
  heritage: HeritageFact[];
}

function enclosingSymbol(ctx: Collector, site: Span): string | undefined {
  let best: SymbolFact | undefined;
  for (const symbol of ctx.symbols) {
    if (!spanContains(symbol.span, site)) continue;
    if (best === undefined || spanSize(symbol.span) < spanSize(best.span)) best = symbol;
  }
  return best?.qualifiedName;
}

function signatureOf(node: SyntaxNode, source: string): string {
  const body = node.childForFieldName("body");
  const end = body ? body.startIndex : node.endIndex;
  return source.slice(node.startIndex, end).replace(/\s+/g, " ").replace(/:$/, "").trim();
}

/** cap doc text so FTS/token size stays bounded (F1 field report) */
const DOC_MAX_LEN = 200;

/** The leading docstring of a def/class body, cleaned and length-bounded. */
function docstringOf(node: SyntaxNode): string | undefined {
  const body = node.childForFieldName("body");
  const first = body?.namedChildren[0];
  if (!first || first.type !== "expression_statement") return undefined;
  const str = first.namedChildren[0];
  if (!str || str.type !== "string") return undefined;
  const text = str.text
    .replace(/^[rbuRBU]*("""|'''|"|')/, "")
    .replace(/("""|'''|"|')\s*$/, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (text === "") return undefined;
  return text.length > DOC_MAX_LEN ? `${text.slice(0, DOC_MAX_LEN)}…` : text;
}

/** decorated_definition wraps the real definition */
function unwrap(node: SyntaxNode): SyntaxNode {
  if (node.type === "decorated_definition") {
    const inner = node.childForFieldName("definition");
    if (inner) return inner;
  }
  return node;
}

function collectDefinition(ctx: Collector, raw: SyntaxNode, memberOf?: string): void {
  const node = unwrap(raw);
  const name = node.childForFieldName("name")?.text;
  if (name === undefined) return;
  const qualifiedName = memberOf ? `${memberOf}.${name}` : name;
  const exported = memberOf === undefined && isPublic(name);
  const visibility = isPublic(name) ? (exported ? "public" : "internal") : "private";

  if (node.type === "function_definition") {
    const doc = docstringOf(node);
    ctx.symbols.push({
      name,
      qualifiedName,
      kind: memberOf ? "method" : "function",
      visibility,
      exported,
      span: span(node),
      signature: signatureOf(node, ctx.source),
      ...(doc !== undefined ? { docComment: doc } : {}),
      ...(memberOf !== undefined ? { memberOf } : {}),
    });
    return;
  }

  if (node.type === "class_definition") {
    const doc = docstringOf(node);
    ctx.symbols.push({
      name,
      qualifiedName,
      kind: "class",
      visibility,
      exported,
      span: span(node),
      ...(doc !== undefined ? { docComment: doc } : {}),
      ...(memberOf !== undefined ? { memberOf } : {}),
    });
    for (const base of node.childForFieldName("superclasses")?.namedChildren ?? []) {
      if (base.type === "identifier" || base.type === "attribute") {
        ctx.heritage.push({
          symbol: qualifiedName,
          clause: "extends",
          target: base.text,
          span: span(base),
        });
      }
    }
    const body = node.childForFieldName("body");
    for (const child of body?.namedChildren ?? []) {
      if (child.type === "function_definition" || child.type === "decorated_definition") {
        collectDefinition(ctx, child, qualifiedName);
      }
    }
  }
}

function collectModuleAssignment(ctx: Collector, statement: SyntaxNode): void {
  const assignment = statement.namedChildren.find((c) => c.type === "assignment");
  const left = assignment?.childForFieldName("left");
  if (left?.type !== "identifier") return;
  const name = left.text;
  ctx.symbols.push({
    name,
    qualifiedName: name,
    kind: name === name.toUpperCase() && /[A-Z]/.test(name) ? "constant" : "variable",
    visibility: isPublic(name) ? "public" : "internal",
    exported: isPublic(name),
    span: span(assignment as SyntaxNode),
  });
}

/** `from .helper import x` → "./helper"; `from ..util import y` → "../util" */
function relativeSpecifier(moduleName: SyntaxNode): string {
  if (moduleName.type !== "relative_import") return moduleName.text.replaceAll(".", ".");
  const prefix = moduleName.namedChildren.find((c) => c.type === "import_prefix")?.text ?? ".";
  const dotted = moduleName.namedChildren.find((c) => c.type === "dotted_name")?.text ?? "";
  const path = dotted.replaceAll(".", "/");
  const up = prefix.length - 1;
  const lead = up === 0 ? "./" : "../".repeat(up);
  return path === "" ? lead.replace(/\/$/, "") || "." : `${lead}${path}`;
}

function collectImports(ctx: Collector, node: SyntaxNode): void {
  if (node.type === "import_statement") {
    for (const child of node.namedChildren) {
      const bindings: ImportBinding[] = [];
      let specifier: string | undefined;
      if (child.type === "dotted_name") {
        specifier = child.text;
        const first = child.text.split(".")[0] as string;
        bindings.push({ local: first, imported: first });
      } else if (child.type === "aliased_import") {
        specifier = child.childForFieldName("name")?.text;
        const alias = child.childForFieldName("alias")?.text;
        if (specifier !== undefined && alias !== undefined) {
          bindings.push({ local: alias, imported: specifier });
        }
      }
      if (specifier !== undefined) {
        ctx.imports.push({ specifier, importKind: "named", span: span(node), bindings });
      }
    }
    return;
  }

  if (node.type === "import_from_statement") {
    const moduleName = node.childForFieldName("module_name");
    if (!moduleName) return;
    const specifier = relativeSpecifier(moduleName);
    const bindings: ImportBinding[] = [];
    let wildcard = false;
    for (const child of node.namedChildren) {
      if (child === moduleName) continue;
      if (child.type === "dotted_name") {
        bindings.push({ local: child.text, imported: child.text });
      } else if (child.type === "aliased_import") {
        const imported = child.childForFieldName("name")?.text;
        const alias = child.childForFieldName("alias")?.text;
        if (imported !== undefined && alias !== undefined)
          bindings.push({ local: alias, imported });
      } else if (child.type === "wildcard_import") {
        wildcard = true;
      }
    }
    ctx.imports.push({
      specifier,
      importKind: wildcard ? "namespace" : "named",
      span: span(node),
      ...(wildcard ? { bindings: [{ local: "*", imported: "*" }] } : { bindings }),
    });
  }
}

function collectCalls(ctx: Collector, root: SyntaxNode): void {
  for (const call of root.descendantsOfType("call")) {
    const fn = call.childForFieldName("function");
    if (!fn) continue;
    if (fn.descendantsOfType("call").length > 0) continue; // chained receivers: unknowable
    // normalize python's own-instance receiver onto the shared callee contract
    const callee = fn.text.replace(/\s+/g, "").replace(/^self\./, "this.");
    const site = span(call);
    const caller = enclosingSymbol(ctx, site);
    ctx.calls.push({
      ...(caller !== undefined ? { caller } : {}),
      callee,
      kind: "call",
      span: site,
    });
  }
}

class PythonAnalyzer implements LanguageAnalyzer {
  readonly #parser = new Parser();

  constructor() {
    // biome-ignore lint/suspicious/noExplicitAny: tree-sitter grammar objects are untyped native bindings
    this.#parser.setLanguage(Python as any);
  }

  extractFacts(text: string, path: string): FileFacts {
    // chunked input, not the bare string — see parse-input.ts (>32KB sources)
    const tree = this.#parser.parse(chunkedParseInput(text));
    const root = tree.rootNode;
    const ctx: Collector = { source: text, symbols: [], imports: [], calls: [], heritage: [] };

    for (const child of root.namedChildren) {
      if (
        child.type === "function_definition" ||
        child.type === "class_definition" ||
        child.type === "decorated_definition"
      ) {
        collectDefinition(ctx, child);
      } else if (child.type === "import_statement" || child.type === "import_from_statement") {
        collectImports(ctx, child);
      } else if (child.type === "expression_statement") {
        collectModuleAssignment(ctx, child);
      }
    }
    collectCalls(ctx, root);

    const seen = new Map<string, number>();
    for (const symbol of ctx.symbols) {
      const key = JSON.stringify([symbol.qualifiedName, symbol.kind]);
      const occurrence = seen.get(key) ?? 0;
      if (occurrence > 0) symbol.disambiguator = occurrence;
      seen.set(key, occurrence + 1);
    }

    const diagnostics: Diagnostic[] = [];
    if (root.hasError) {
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
      languageId: "python",
      parseStatus: root.hasError ? "partial" : "ok",
      loc: countLines(text),
      symbols: ctx.symbols,
      imports: ctx.imports,
      reExports: [],
      calls: ctx.calls,
      heritage: ctx.heritage,
      references: [],
      diagnostics,
    };
  }
}

export function createPythonAnalyzer(): LanguageAnalyzer {
  return new PythonAnalyzer();
}
