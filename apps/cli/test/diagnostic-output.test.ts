/**
 * E2E for the grouped diagnostic presentation (dogfooding 2026-07-11,
 * Issue 6): grouping with example caps on cold scans, one suppression line
 * on unchanged incremental scans, --debug for the verbatim list — and the
 * non-negotiable invariant that RunReport.diagnostics (--json, --fail-on)
 * is identical cold vs warm.
 */
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, test } from "vitest";

const execFileAsync = promisify(execFile);
const cliEntry = fileURLToPath(new URL("../dist/src/index.js", import.meta.url));

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

/** five files, each with one unresolved relative import → five RIE1401 warnings */
async function makeRepo(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "rie-diag-out-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "package.json"), '{ "name": "diag-repo" }\n', "utf8");
  await mkdir(join(root, "src"), { recursive: true });
  for (let i = 1; i <= 5; i++) {
    await writeFile(
      join(root, "src", `f${i}.ts`),
      `import { x } from "./missing-${i}";\nexport const y${i} = 1;\n`,
      "utf8",
    );
  }
  return root;
}

function diagnosticLines(stderr: string): string[] {
  return stderr.split("\n").filter((l) => l.includes("[RIE") || l.includes("suppressed"));
}

describe("rie scan diagnostic output (e2e)", () => {
  test("suppression, --debug, and cold-vs-warm completeness", async () => {
    const root = await makeRepo();

    // cold --json: complete diagnostics, no reanalyzed field
    const { stdout: coldOut } = await execFileAsync("node", [cliEntry, "scan", root, "--json"]);
    const coldReport = JSON.parse(coldOut);
    expect(coldReport.diagnostics).toHaveLength(5);
    expect(coldReport.files.reanalyzed).toBeUndefined();

    // warm human: exactly one suppression line, no per-diagnostic detail
    const { stderr: warmErr } = await execFileAsync("node", [cliEntry, "scan", root]);
    const warmLines = diagnosticLines(warmErr);
    expect(warmLines).toHaveLength(1);
    expect(warmLines[0]).toContain(
      "5 diagnostic(s) from unchanged files suppressed (0 error(s), 5 warning(s), 0 info)",
    );
    expect(warmErr).not.toContain("[RIE1401]");

    // warm --debug: all five verbatim, nothing suppressed or capped
    const { stderr: debugErr } = await execFileAsync("node", [cliEntry, "scan", root, "--debug"]);
    const debugLines = diagnosticLines(debugErr);
    expect(debugLines.filter((l) => l.includes("[RIE1401]"))).toHaveLength(5);
    expect(debugErr).not.toContain("suppressed");
    expect(debugErr).not.toContain("more —");

    // completeness invariant: warm --json diagnostics identical to cold's
    const { stdout: warmOut } = await execFileAsync("node", [cliEntry, "scan", root, "--json"]);
    const warmReport = JSON.parse(warmOut);
    expect(warmReport.diagnostics).toEqual(coldReport.diagnostics);
    expect(warmReport.files.reanalyzed).toEqual([]);

    // --fail-on still gates on the complete set during a quiet warm scan
    let failOnExit = 0;
    try {
      await execFileAsync("node", [cliEntry, "scan", root, "--fail-on", "warning"]);
    } catch (error) {
      failOnExit = (error as { code?: number }).code ?? -1;
    }
    expect(failOnExit).toBe(3);

    // touching one file keeps its diagnostic detailed, suppresses the rest
    await writeFile(
      join(root, "src", "f1.ts"),
      `import { x } from "./missing-1";\nexport const y1 = 2;\n`,
      "utf8",
    );
    const { stderr: touchedErr } = await execFileAsync("node", [cliEntry, "scan", root]);
    const touchedLines = diagnosticLines(touchedErr);
    expect(touchedLines).toHaveLength(2);
    expect(touchedLines[0]).toContain('"./missing-1"');
    expect(touchedLines[1]).toContain("4 diagnostic(s) from unchanged files suppressed");
    // seven CLI spawns — vitest's 5s default flakes under the parallel gauntlet
  }, 30_000);

  test("cold scans group by code: three examples plus an —and N more— line", async () => {
    const root = await makeRepo();
    const { stderr } = await execFileAsync("node", [cliEntry, "scan", root]);
    const lines = diagnosticLines(stderr);
    expect(lines.filter((l) => l.includes("Unresolved import"))).toHaveLength(3);
    expect(lines.some((l) => l.includes("… and 2 more — rerun with --debug"))).toBe(true);
    expect(lines).toHaveLength(4);
  }, 15_000);
});
