/**
 * Language adapter contracts (docs/06-Pipeline/ParserArchitecture.md,
 * docs/06-Pipeline/LanguageDetection.md, docs/06-Pipeline/SemanticAnalysis.md).
 * @ri-engine/rie-core depends only on these interfaces; concrete adapters
 * (@ri-engine/rie-lang-typescript, ...) implement them and are composed at the edge
 * (apps/cli) — the same dependency inversion as GraphStore (ADR-006,
 * docs/03-Architecture/ModuleBoundaries.md).
 */
import type { Diagnostic } from "../diagnostics/diagnostic.js";
import type { ImportKind } from "../graph/edge-types.js";
import type { ParseStatus, Span, SymbolKind, SymbolVisibility } from "../graph/node-types.js";

/** One symbol declaration recovered from a file (stage ⑥, per-file facts). */
export interface SymbolFact {
  name: string;
  /** dotted path within the module, e.g. "AuthService.login" */
  qualifiedName: string;
  kind: SymbolKind;
  visibility: SymbolVisibility;
  exported: boolean;
  span: Span;
  signature?: string;
  /** leading doc comment (JSDoc / line-comment block), cleaned and length-bounded */
  docComment?: string;
  /** qualifiedName of the enclosing symbol — drives MEMBER_OF */
  memberOf?: string;
  /** deterministic ordinal separating same-(qualifiedName, kind) duplicates (overloads) */
  disambiguator?: number;
}

/** One name bound by an import statement (drives cross-file symbol resolution). */
export interface ImportBinding {
  /** the local name in this module */
  local: string;
  /** the exported name in the target: a name, "default", or "*" (namespace) */
  imported: string;
}

/** One import statement in a file. */
export interface ImportFact {
  specifier: string;
  importKind: ImportKind;
  span: Span;
  bindings?: ImportBinding[];
}

/** One call/new site, attributed to its innermost enclosing symbol. */
export interface CallFact {
  /** qualifiedName of the enclosing symbol; undefined = module level */
  caller?: string;
  /** callee expression as written, e.g. "hashPassword", "this.validate", "ns.helper" */
  callee: string;
  kind: "call" | "new";
  span: Span;
}

/** One extends/implements clause entry on a class or interface. */
export interface HeritageFact {
  /** qualifiedName of the declaring symbol */
  symbol: string;
  clause: "extends" | "implements";
  /** target name as written */
  target: string;
  span: Span;
}

/** One non-call use of an imported binding (value or type position). */
export interface ReferenceFact {
  /** qualifiedName of the enclosing symbol; undefined = module level */
  context?: string;
  /** the referenced local (import-bound) name */
  name: string;
  span: Span;
}

/** One re-export statement (`export ... from "spec"`); linked cross-file in M2+. */
export interface ReExportFact {
  specifier: string;
  /** undefined = `export * from` */
  names?: string[];
  span: Span;
}

/** Everything per-file analysis recovers from one file — the linker's input. */
export interface FileFacts {
  /** repo-relative POSIX path */
  path: string;
  languageId: string;
  parseStatus: ParseStatus;
  loc: number;
  symbols: SymbolFact[];
  imports: ImportFact[];
  reExports: ReExportFact[];
  calls: CallFact[];
  heritage: HeritageFact[];
  references: ReferenceFact[];
  diagnostics: Diagnostic[];
}

/** Per-language analysis: parse + normalize + extract facts (stages ④–⑥). */
export interface LanguageAnalyzer {
  extractFacts(text: string, path: string): FileFacts;
}

/** Registry entry describing one supported language (LanguageDetection.md). */
export interface LanguageDescriptor {
  /** stable id, e.g. "typescript" */
  id: string;
  displayName: string;
  /** lowercase, dot-prefixed: [".ts", ".tsx"] */
  extensions: string[];
  /** exact filenames (e.g. ["Dockerfile"]) for extension-less detection */
  filenames?: string[];
  /** pinned grammar version — participates in cache keys + provenance */
  grammarVersion: string;
  createAnalyzer(): LanguageAnalyzer;
}
