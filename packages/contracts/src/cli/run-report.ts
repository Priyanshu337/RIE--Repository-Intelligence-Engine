/**
 * The shape returned by `rie scan --json` (docs/08-CLI/Commands.md).
 */
import type { Diagnostic } from "../diagnostics/diagnostic.js";

export interface RunReport {
  /** e.g. "scan" */
  command: string;
  ok: boolean;
  graph: {
    nodes: number;
    edges: number;
    /** stable graph hash (determinism signal) */
    hash: string;
    schemaVersion: string;
  };
  files: {
    discovered: number;
    parsed: number;
    skipped: number;
    /** for incremental runs */
    changed?: number;
    /**
     * repo-relative POSIX paths analyzed this run (freshly parsed or
     * attempted-and-crashed), sorted; present on incremental runs only.
     * Lets presenters separate fresh diagnostics from cache replays.
     */
    reanalyzed?: string[];
  };
  /** files removed from the persisted graph this run (deleted or newly ignored — field report I6); 0 without a store */
  prunedFiles: number;
  /** nodes those pruned files owned */
  prunedNodes: number;
  /** per-stage timings */
  timingsMs: Record<string, number>;
  diagnostics: Diagnostic[];
  plugins?: Record<string, { ok: boolean; outputs?: string[]; error?: string }>;
  engineVersion: string;
  incremental: boolean;
}

/**
 * Exit codes (docs/08-CLI/ErrorHandling.md):
 *   0  success (warnings allowed by default)
 *   1  runtime failure (couldn't complete)
 *   2  usage / configuration error
 *   3  completed but with error-severity diagnostics (opt-in via --fail-on)
 */
export const EXIT_CODES = {
  success: 0,
  runtimeFailure: 1,
  usageError: 2,
  failOnDiagnostics: 3,
} as const;
