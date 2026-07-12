/**
 * Human-mode diagnostic rendering (dogfooding 2026-07-11, Issue 6;
 * docs/08-CLI/ErrorHandling.md). One presentation layer for every command:
 * groups by code with a bounded number of example lines, `--debug` restores
 * the verbatim list, and incremental runs collapse diagnostics attributable
 * to not-re-analyzed files into a single summary line. This never touches
 * `RunReport.diagnostics` — `--json` consumers and `--fail-on` gating always
 * see the complete set.
 */
import type { Diagnostic, DiagnosticSeverity } from "@priyanshu-dev0104/rie-contracts";

export const DIAGNOSTIC_EXAMPLES_PER_CODE = 3;

export function formatDiagnostic(diagnostic: Diagnostic): string {
  return `${diagnostic.severity}: [${diagnostic.code}] ${diagnostic.message}`;
}

export interface PrintDiagnosticsOptions {
  /** print every diagnostic verbatim — no grouping, no suppression */
  debug?: boolean;
  /** drop non-errors before anything else (watch-rescan semantics) */
  errorsOnly?: boolean;
  /** the run reused cached facts — enables unchanged-file suppression */
  incremental?: boolean;
  /** paths analyzed this run (RunReport.files.reanalyzed); undefined disables suppression */
  reanalyzed?: readonly string[];
  /** example lines printed per diagnostic code before "… and N more" */
  maxExamples?: number;
  /** line sink (no trailing newline); defaults to stderr */
  write?: (line: string) => void;
}

export function printDiagnostics(
  diagnostics: readonly Diagnostic[],
  options: PrintDiagnosticsOptions = {},
): void {
  const {
    debug = false,
    errorsOnly = false,
    incremental = false,
    reanalyzed,
    maxExamples = DIAGNOSTIC_EXAMPLES_PER_CODE,
    write = (line: string) => process.stderr.write(`${line}\n`),
  } = options;

  let visible = errorsOnly ? diagnostics.filter((d) => d.severity === "error") : [...diagnostics];

  if (debug) {
    for (const diagnostic of visible) write(formatDiagnostic(diagnostic));
    return;
  }

  // diagnostics without a file are never suppressed — they describe the run
  let suppressed: Diagnostic[] = [];
  if (incremental && reanalyzed !== undefined) {
    const fresh = new Set(reanalyzed);
    suppressed = visible.filter((d) => d.file !== undefined && !fresh.has(d.file));
    visible = visible.filter((d) => d.file === undefined || fresh.has(d.file));
  }

  const groups = new Map<string, Diagnostic[]>();
  for (const diagnostic of visible) {
    const group = groups.get(diagnostic.code);
    if (group) group.push(diagnostic);
    else groups.set(diagnostic.code, [diagnostic]);
  }
  for (const [code, members] of groups) {
    for (const diagnostic of members.slice(0, maxExamples)) write(formatDiagnostic(diagnostic));
    const remaining = members.length - maxExamples;
    if (remaining > 0) {
      const severity = (members[0] as Diagnostic).severity;
      write(
        `${severity}: [${code}] … and ${remaining} more — rerun with --debug for the full list`,
      );
    }
  }

  if (suppressed.length > 0) {
    const count = (severity: DiagnosticSeverity): number =>
      suppressed.filter((d) => d.severity === severity).length;
    write(
      `info: ${suppressed.length} diagnostic(s) from unchanged files suppressed ` +
        `(${count("error")} error(s), ${count("warning")} warning(s), ${count("info")} info) — ` +
        `rerun with --debug for the full list`,
    );
  }
}
