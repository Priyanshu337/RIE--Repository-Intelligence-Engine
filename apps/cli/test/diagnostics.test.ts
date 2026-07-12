/**
 * Human-mode diagnostic printing (dogfooding 2026-07-11, Issue 6): grouped
 * by code with a bounded number of example lines, --debug for the verbatim
 * list, and incremental runs collapsing unchanged-file diagnostics into one
 * summary line. RunReport itself always stays complete — this is purely a
 * stderr presentation layer.
 */
import type { Diagnostic, DiagnosticSeverity } from "@priyanshu-dev0104/rie-contracts";
import { describe, expect, test } from "vitest";
import { formatDiagnostic, printDiagnostics } from "../src/commands/diagnostics.js";

function diag(
  code: string,
  severity: DiagnosticSeverity,
  message: string,
  file?: string,
): Diagnostic {
  return { code, severity, message, ...(file !== undefined ? { file } : {}) };
}

function collect(): { lines: string[]; write: (line: string) => void } {
  const lines: string[] = [];
  return { lines, write: (line) => lines.push(line) };
}

describe("formatDiagnostic", () => {
  test("reproduces the historical single-line format exactly", () => {
    expect(
      formatDiagnostic(diag("RIE1401", "warning", 'Unresolved import "./x" in src/a.ts')),
    ).toBe('warning: [RIE1401] Unresolved import "./x" in src/a.ts');
  });
});

describe("printDiagnostics", () => {
  const five = [1, 2, 3, 4, 5].map((i) =>
    diag("RIE1401", "warning", `Unresolved import "./m${i}" in src/f${i}.ts`, `src/f${i}.ts`),
  );

  test("three or fewer diagnostics of one code print verbatim, in order", () => {
    const { lines, write } = collect();
    printDiagnostics(five.slice(0, 3), { write });
    expect(lines).toEqual(five.slice(0, 3).map(formatDiagnostic));
  });

  test("more than three of one code: three examples plus an —and N more— line", () => {
    const { lines, write } = collect();
    printDiagnostics(five, { write });
    expect(lines).toEqual([
      ...five.slice(0, 3).map(formatDiagnostic),
      "warning: [RIE1401] … and 2 more — rerun with --debug for the full list",
    ]);
  });

  test("exactly three: no —more— line", () => {
    const { lines, write } = collect();
    printDiagnostics(five.slice(0, 3), { write });
    expect(lines).toHaveLength(3);
    expect(lines.some((l) => l.includes("more"))).toBe(false);
  });

  test("groups follow first-occurrence order; members keep input order", () => {
    const a1 = diag("RIE1401", "warning", "a1");
    const b1 = diag("RIE1302", "error", "b1");
    const a2 = diag("RIE1401", "warning", "a2");
    const { lines, write } = collect();
    printDiagnostics([a1, b1, a2], { write });
    expect(lines).toEqual([a1, a2, b1].map(formatDiagnostic));
  });

  test("errorsOnly filters before grouping (watch-rescan semantics)", () => {
    const mixed = [
      diag("RIE1302", "error", "boom", "src/a.ts"),
      diag("RIE1401", "warning", "warn", "src/b.ts"),
      diag("RIE1402", "info", "note", "src/c.ts"),
    ];
    const { lines, write } = collect();
    printDiagnostics(mixed, { errorsOnly: true, write });
    expect(lines).toEqual(["error: [RIE1302] boom"]);
  });

  test("debug prints every line verbatim — no grouping, no suppression", () => {
    const { lines, write } = collect();
    printDiagnostics(five, {
      debug: true,
      incremental: true,
      reanalyzed: [],
      write,
    });
    expect(lines).toEqual(five.map(formatDiagnostic));
  });

  test("incremental runs collapse unchanged-file diagnostics into one summary line", () => {
    const mixed = [
      diag("RIE1302", "error", "crashed", "src/changed.ts"),
      diag("RIE1302", "error", "old crash", "src/old1.ts"),
      diag("RIE1401", "warning", "old warn 1", "src/old2.ts"),
      diag("RIE1401", "warning", "old warn 2", "src/old3.ts"),
      diag("RIE1401", "warning", "old warn 3", "src/old4.ts"),
      diag("RIE1000", "info", "no file, always shown"),
    ];
    const { lines, write } = collect();
    printDiagnostics(mixed, { incremental: true, reanalyzed: ["src/changed.ts"], write });
    expect(lines).toEqual([
      "error: [RIE1302] crashed",
      "info: [RIE1000] no file, always shown",
      "info: 4 diagnostic(s) from unchanged files suppressed (1 error(s), 3 warning(s), 0 info) — rerun with --debug for the full list",
    ]);
  });

  test("zero-change incremental run: everything file-attributed collapses", () => {
    const { lines, write } = collect();
    printDiagnostics(five, { incremental: true, reanalyzed: [], write });
    expect(lines).toEqual([
      "info: 5 diagnostic(s) from unchanged files suppressed (0 error(s), 5 warning(s), 0 info) — rerun with --debug for the full list",
    ]);
  });

  test("incremental without a reanalyzed list (older report shape): grouping only", () => {
    const { lines, write } = collect();
    printDiagnostics(five, { incremental: true, write });
    expect(lines).toHaveLength(4);
    expect(lines.some((l) => l.includes("suppressed"))).toBe(false);
  });

  test("errorsOnly + incremental: suppressed count includes only surviving errors", () => {
    const mixed = [
      diag("RIE1302", "error", "old crash", "src/old.ts"),
      diag("RIE1401", "warning", "old warn", "src/old2.ts"),
    ];
    const { lines, write } = collect();
    printDiagnostics(mixed, { errorsOnly: true, incremental: true, reanalyzed: [], write });
    expect(lines).toEqual([
      "info: 1 diagnostic(s) from unchanged files suppressed (1 error(s), 0 warning(s), 0 info) — rerun with --debug for the full list",
    ]);
  });

  test("deterministic: identical input yields identical output", () => {
    const a = collect();
    const b = collect();
    printDiagnostics(five, { incremental: true, reanalyzed: ["src/f1.ts"], write: a.write });
    printDiagnostics(five, { incremental: true, reanalyzed: ["src/f1.ts"], write: b.write });
    expect(a.lines).toEqual(b.lines);
  });

  test("no diagnostics: writes nothing", () => {
    const { lines, write } = collect();
    printDiagnostics([], { write });
    printDiagnostics([], { incremental: true, reanalyzed: [], write });
    expect(lines).toEqual([]);
  });
});
