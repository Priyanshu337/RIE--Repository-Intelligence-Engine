/**
 * Standard error type used engine-wide. Repo/config problems become
 * Diagnostics (collected, non-fatal); programmer errors throw instead
 * (docs/12-Engineering-Standards/ErrorHandling.md).
 */
import type { Span } from "../graph/node-types.js";

export type DiagnosticSeverity = "error" | "warning" | "info";

export interface Diagnostic {
  /** stable, greppable code, e.g. "RIE1302" — see code ranges below */
  code: string;
  severity: DiagnosticSeverity;
  /** actionable, plain language */
  message: string;
  /** repo-relative */
  file?: string;
  span?: Span;
  /** suggested fix */
  hint?: string;
  /** canonical link */
  docsUrl?: string;
  data?: Record<string, unknown>;
}

/**
 * Diagnostic code ranges (docs/08-CLI/ErrorHandling.md):
 *   RIE10xx  Discovery / filesystem
 *   RIE11xx  Classification
 *   RIE12xx  Language detection
 *   RIE13xx  Parsing
 *   RIE14xx  Semantic analysis / linking
 *   RIE15xx  Graph build / store
 *   RIE2xxx  Configuration
 *   RIE3xxx  Plugins
 *   RIE9xxx  Internal / unexpected
 */
export const DIAGNOSTIC_CODE_RANGES = {
  discovery: "RIE10xx",
  classification: "RIE11xx",
  languageDetection: "RIE12xx",
  parsing: "RIE13xx",
  semanticAnalysis: "RIE14xx",
  graphBuild: "RIE15xx",
  configuration: "RIE2xxx",
  plugins: "RIE3xxx",
  internal: "RIE9xxx",
} as const;
