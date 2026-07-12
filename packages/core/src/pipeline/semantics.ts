/**
 * Stage ⑦b — Semantic cross-file linking (docs/06-Pipeline/SemanticAnalysis.md):
 * resolves call/new/heritage/reference facts to declared symbols across the
 * module set. Resolution is conservative — a target is linked only when it
 * can be pinned (local scope → import bindings → re-export chains → `this.`
 * members → namespace paths → unique-method fallback); ambiguity means no
 * edge, never a guess (EdgeTypes.md §No fabrication). Heuristic resolutions
 * carry `confidence < 1`; full-confidence links carry none.
 */
import type { Diagnostic, FileFacts, Span, SymbolFact } from "@priyanshu-dev0104/rie-contracts";
import type { ResolvedImport } from "./link.js";

export type SemanticLinkType = "CALLS" | "INSTANTIATES" | "EXTENDS" | "IMPLEMENTS" | "REFERENCES";

export interface SemanticLink {
  type: SemanticLinkType;
  srcModule: string;
  srcSymbol: SymbolFact;
  dstModule: string;
  dstSymbol: SymbolFact;
  site?: Span;
  /** present only for heuristic resolutions (< 1) */
  confidence?: number;
}

export interface SemanticsResult {
  links: SemanticLink[];
  diagnostics: Diagnostic[];
}

interface Resolution {
  module: string;
  symbol: SymbolFact;
  confidence?: number;
}

const CALLABLE_KINDS = new Set([
  "function",
  "method",
  "getter",
  "setter",
  "constructor",
  "constant",
  "variable",
]);

const TYPE_KINDS = new Set(["class", "interface"]);

function isTopLevel(symbol: SymbolFact): boolean {
  return !symbol.qualifiedName.includes(".");
}

class Linker {
  readonly #facts: ReadonlyMap<string, FileFacts>;
  /** importer → specifier → resolved module path */
  readonly #specifierTargets = new Map<string, Map<string, string>>();
  /** module → first-occurrence symbol by qualifiedName */
  readonly #symbolTables = new Map<string, Map<string, SymbolFact>>();
  /** module → exported name → declaring (module, symbol), re-exports chased */
  readonly #exportTables = new Map<string, Map<string, Resolution>>();
  #exportInProgress = new Set<string>();

  constructor(facts: ReadonlyMap<string, FileFacts>, resolvedImports: ResolvedImport[]) {
    this.#facts = facts;
    for (const imp of resolvedImports) {
      let bySpecifier = this.#specifierTargets.get(imp.importerPath);
      if (!bySpecifier) {
        bySpecifier = new Map();
        this.#specifierTargets.set(imp.importerPath, bySpecifier);
      }
      if (!bySpecifier.has(imp.specifier)) bySpecifier.set(imp.specifier, imp.targetPath);
    }
  }

  symbolTable(path: string): Map<string, SymbolFact> {
    let table = this.#symbolTables.get(path);
    if (!table) {
      table = new Map();
      for (const symbol of this.#facts.get(path)?.symbols ?? []) {
        if (!table.has(symbol.qualifiedName)) table.set(symbol.qualifiedName, symbol);
      }
      this.#symbolTables.set(path, table);
    }
    return table;
  }

  /** exported name → declaring symbol, following named and star re-exports (cycle-safe). */
  exportTable(path: string): Map<string, Resolution> {
    const cached = this.#exportTables.get(path);
    if (cached) return cached;
    if (this.#exportInProgress.has(path)) return new Map();
    this.#exportInProgress.add(path);

    const table = new Map<string, Resolution>();
    const facts = this.#facts.get(path);
    if (facts) {
      for (const symbol of facts.symbols) {
        if (symbol.exported && isTopLevel(symbol) && !table.has(symbol.qualifiedName)) {
          table.set(symbol.qualifiedName, { module: path, symbol });
        }
      }
      for (const reExport of facts.reExports) {
        const target = this.#specifierTargets.get(path)?.get(reExport.specifier);
        if (target === undefined) continue;
        const targetTable = this.exportTable(target);
        if (reExport.names) {
          for (const name of reExport.names) {
            const entry = targetTable.get(name);
            if (entry && !table.has(name)) table.set(name, entry);
          }
        } else {
          // export * — merge in deterministic name order; first declaration wins
          for (const name of [...targetTable.keys()].sort()) {
            const entry = targetTable.get(name);
            if (entry && !table.has(name)) table.set(name, entry);
          }
        }
      }
    }

    this.#exportInProgress.delete(path);
    this.#exportTables.set(path, table);
    return table;
  }

  /** local/imported binding of a plain name in `module` (no heuristics). */
  resolveName(module: string, name: string): Resolution | undefined {
    const local = this.symbolTable(module).get(name);
    if (local && isTopLevel(local)) return { module, symbol: local };
    return this.resolveBinding(module, name);
  }

  /** resolution strictly through this module's import bindings. */
  resolveBinding(module: string, name: string): Resolution | undefined {
    const facts = this.#facts.get(module);
    if (!facts) return undefined;
    for (const imp of facts.imports) {
      const binding = imp.bindings?.find((b) => b.local === name);
      if (!binding || binding.imported === "*") continue;
      const target = this.#specifierTargets.get(module)?.get(imp.specifier);
      if (target === undefined) continue;
      const entry = this.exportTable(target).get(binding.imported);
      if (entry) return entry;
    }
    return undefined;
  }

  namespaceTarget(module: string, local: string): string | undefined {
    const facts = this.#facts.get(module);
    if (!facts) return undefined;
    for (const imp of facts.imports) {
      if (imp.bindings?.some((b) => b.local === local && b.imported === "*")) {
        return this.#specifierTargets.get(module)?.get(imp.specifier);
      }
    }
    return undefined;
  }

  /** modules this module imports (relative, resolved), deterministic order. */
  importedModules(module: string): string[] {
    return [...new Set(this.#specifierTargets.get(module)?.values() ?? [])].sort();
  }

  /** unique method/getter/setter named `name` across this module + its imports. */
  uniqueMember(module: string, name: string): Resolution | undefined {
    const candidates: Resolution[] = [];
    for (const path of [module, ...this.importedModules(module)]) {
      for (const symbol of this.#facts.get(path)?.symbols ?? []) {
        if (symbol.name !== name || isTopLevel(symbol)) continue;
        if (symbol.kind !== "method" && symbol.kind !== "getter" && symbol.kind !== "setter")
          continue;
        if (symbol.disambiguator !== undefined) continue; // overload duplicates share the base target
        candidates.push({ module: path, symbol });
        if (candidates.length > 1) return undefined;
      }
    }
    return candidates.length === 1
      ? { ...(candidates[0] as Resolution), confidence: 0.7 }
      : undefined;
  }

  resolveCallee(
    module: string,
    caller: string | undefined,
    callee: string,
  ): Resolution | undefined {
    const parts = callee.split(".");

    if (parts.length === 1) {
      return this.resolveName(module, callee);
    }

    // this.method() — member of the caller's own class
    if (parts[0] === "this" && caller?.includes(".")) {
      const cls = caller.slice(0, caller.lastIndexOf("."));
      if (parts.length === 2) {
        const member = this.symbolTable(module).get(`${cls}.${parts[1]}`);
        if (member) return { module, symbol: member, confidence: 0.95 };
      }
      // deeper this.field.method chains: the receiver is a known instance
      // field, so a unique method name across this module + its imports is
      // trustworthy enough for a low-confidence edge
      const last = parts.at(-1);
      return last !== undefined ? this.uniqueMember(module, last) : undefined;
    }

    if (parts.length === 2) {
      const [head, prop] = parts as [string, string];
      const nsTarget = this.namespaceTarget(module, head);
      if (nsTarget !== undefined) {
        const entry = this.exportTable(nsTarget).get(prop);
        if (entry) return { ...entry, confidence: 0.9 };
      }
      const headResolution = this.resolveName(module, head);
      if (headResolution && TYPE_KINDS.has(headResolution.symbol.kind)) {
        const member = this.symbolTable(headResolution.module).get(
          `${headResolution.symbol.qualifiedName}.${prop}`,
        );
        if (member) return { module: headResolution.module, symbol: member, confidence: 0.85 };
      }
    }

    // any other dotted receiver (globals like console.*, locals, call results)
    // is unknowable without type inference — no edge, never a guess
    return undefined;
  }

  /** heritage/type targets: plain name or namespace path — no method heuristics. */
  resolveTypeName(module: string, target: string): Resolution | undefined {
    const parts = target.split(".");
    if (parts.length === 1) return this.resolveName(module, target);
    if (parts.length === 2) {
      const [head, prop] = parts as [string, string];
      const nsTarget = this.namespaceTarget(module, head);
      if (nsTarget !== undefined) {
        const entry = this.exportTable(nsTarget).get(prop);
        if (entry) return { ...entry, confidence: 0.9 };
      }
    }
    return undefined;
  }
}

export function linkSemantics(
  factsByPath: ReadonlyMap<string, FileFacts>,
  resolvedImports: ResolvedImport[],
): SemanticsResult {
  const linker = new Linker(factsByPath, resolvedImports);
  const links: SemanticLink[] = [];
  const diagnostics: Diagnostic[] = [];
  const seen = new Set<string>();

  const push = (link: SemanticLink): void => {
    const key = JSON.stringify([
      link.type,
      link.srcModule,
      link.srcSymbol.qualifiedName,
      link.srcSymbol.kind,
      link.dstModule,
      link.dstSymbol.qualifiedName,
      link.dstSymbol.kind,
    ]);
    if (seen.has(key)) return;
    seen.add(key);
    links.push(link);
  };

  for (const module of [...factsByPath.keys()].sort()) {
    const facts = factsByPath.get(module);
    if (!facts) continue;
    const symbols = linker.symbolTable(module);

    for (const call of facts.calls) {
      if (call.caller === undefined) continue; // CALLS/INSTANTIATES are Symbol→Symbol
      const srcSymbol = symbols.get(call.caller);
      if (!srcSymbol) continue;
      const resolution = linker.resolveCallee(module, call.caller, call.callee);
      if (!resolution) continue;

      if (call.kind === "new") {
        if (resolution.symbol.kind !== "class") continue;
        push({
          type: "INSTANTIATES",
          srcModule: module,
          srcSymbol,
          dstModule: resolution.module,
          dstSymbol: resolution.symbol,
          site: call.span,
          ...(resolution.confidence !== undefined ? { confidence: resolution.confidence } : {}),
        });
      } else {
        if (!CALLABLE_KINDS.has(resolution.symbol.kind)) continue;
        push({
          type: "CALLS",
          srcModule: module,
          srcSymbol,
          dstModule: resolution.module,
          dstSymbol: resolution.symbol,
          site: call.span,
          ...(resolution.confidence !== undefined ? { confidence: resolution.confidence } : {}),
        });
      }
    }

    for (const heritage of facts.heritage) {
      const srcSymbol = symbols.get(heritage.symbol);
      if (!srcSymbol) continue;
      const resolution = linker.resolveTypeName(module, heritage.target);
      if (!resolution || !TYPE_KINDS.has(resolution.symbol.kind)) continue;
      push({
        type: heritage.clause === "extends" ? "EXTENDS" : "IMPLEMENTS",
        srcModule: module,
        srcSymbol,
        dstModule: resolution.module,
        dstSymbol: resolution.symbol,
        site: heritage.span,
        ...(resolution.confidence !== undefined ? { confidence: resolution.confidence } : {}),
      });
    }

    for (const reference of facts.references) {
      if (reference.context === undefined) continue;
      const srcSymbol = symbols.get(reference.context);
      if (!srcSymbol) continue;
      // references are import-bound by construction — resolve through bindings only
      const resolution = linker.resolveBinding(module, reference.name);
      if (!resolution) continue;
      push({
        type: "REFERENCES",
        srcModule: module,
        srcSymbol,
        dstModule: resolution.module,
        dstSymbol: resolution.symbol,
        site: reference.span,
      });
    }
  }

  return { links, diagnostics };
}
