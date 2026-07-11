/**
 * Graph node labels and their property shapes.
 * Source of truth: docs/05-KnowledgeGraph/NodeTypes.md
 */

export type NodeLabel = "Repository" | "Directory" | "File" | "Module" | "Package" | "Symbol";

/** 1-based source span. */
export interface Span {
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
}

export interface RepositoryProps {
  name: string;
  vcs: "git" | "none";
  /** provenance only */
  commit?: string;
  schemaVersion: string;
  languages: string[];
}

export interface DirectoryProps {
  /** repo-relative, POSIX */
  path: string;
  name: string;
}

export type FileKind = "source" | "config" | "doc" | "data" | "binary" | "generated" | "vendor";

export type ParseStatus = "ok" | "partial" | "skipped";

export interface FileProps {
  /** repo-relative, POSIX — identity source */
  path: string;
  name: string;
  ext: string;
  kind: FileKind;
  language?: string;
  /** change detection + cache key */
  contentHash: string;
  size: number;
  loc?: number;
  parseStatus?: ParseStatus;
}

export interface ModuleProps {
  /** language-resolved module specifier */
  moduleId: string;
  language: string;
}

export interface PackageProps {
  name: string;
  /** external deps */
  version?: string;
  /** true = third-party */
  external: boolean;
  /** internal packages */
  manifestPath?: string;
  ecosystem?: string;
}

export type SymbolKind =
  | "function"
  | "method"
  | "class"
  | "interface"
  | "type"
  | "typeAlias"
  | "enum"
  | "enumMember"
  | "variable"
  | "constant"
  | "field"
  | "property"
  | "parameter"
  | "namespace"
  | "module"
  | "constructor"
  | "getter"
  | "setter";

export type SymbolVisibility = "public" | "private" | "protected" | "internal" | "unknown";

export interface SymbolProps {
  name: string;
  qualifiedName: string;
  kind: SymbolKind;
  visibility: SymbolVisibility;
  exported: boolean;
  signature?: string;
  docComment?: string;
  language: string;
  span: Span;
  /** provenance */
  fileId: string;
  deprecated?: boolean;
}
