/**
 * Graph edge types and their property shapes.
 * Source of truth: docs/05-KnowledgeGraph/EdgeTypes.md
 */
import type { Span } from "./node-types.js";

export type EdgeType =
  // structural
  | "CONTAINS"
  | "DECLARES"
  | "MEMBER_OF"
  // dependency
  | "IMPORTS"
  | "EXPORTS"
  | "DEPENDS_ON"
  // reference
  | "CALLS"
  | "REFERENCES"
  | "INSTANTIATES"
  | "TYPED_AS"
  // type hierarchy
  | "EXTENDS"
  | "IMPLEMENTS"
  | "OVERRIDES";

export interface OrdinalProps {
  /** disambiguates repeated edges of the same type between the same endpoints, e.g. overloads */
  ordinal?: number;
}

export type ImportKind = "default" | "named" | "namespace" | "sideEffect" | "dynamic" | "typeOnly";

export interface ImportsProps {
  specifier: string;
  importKind: ImportKind;
  /** false when the target is unknown — a Diagnostic is emitted, never a fabricated edge */
  resolved: boolean;
}

export interface ExportsProps {
  exportName?: string;
  reExportFrom?: string;
}

export interface DependsOnProps {
  scope?: string;
  aggregate?: boolean;
}

export interface CallsProps {
  callSite: Span;
  dynamic?: boolean;
  resolved: boolean;
  confidence?: number;
}

export interface ReferencesProps {
  site: Span;
  resolved: boolean;
  confidence?: number;
}

export interface InstantiatesProps {
  site: Span;
  resolved: boolean;
}

export interface TypedAsProps {
  resolved: boolean;
}
