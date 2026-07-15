/**
 * Golden-file comparison (docs/09-Implementation/TestingStrategy.md). Because
 * pipeline stages are deterministic, a stage's output on a fixture is
 * snapshotted and compared; updating a golden is a deliberate act via
 * `--update-goldens`, never automatic.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface GoldenOptions {
  /** directory the golden files live in (typically alongside the fixture) */
  dir: string;
}

export function expectGoldenMatch(
  actualContent: string,
  fixtureName: string,
  stageName: string,
  opts: GoldenOptions,
): void {
  const path = join(opts.dir, `${fixtureName}.${stageName}.golden`);
  const shouldUpdate =
    process.argv.includes("--update-goldens") || process.env.RIE_UPDATE_GOLDENS === "1";

  if (shouldUpdate || !existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, actualContent, "utf8");
    return;
  }

  const expected = readFileSync(path, "utf8");
  if (expected !== actualContent) {
    throw new Error(
      `Golden mismatch for ${fixtureName}/${stageName} at ${path}.\n` +
        "Run with --update-goldens to re-baseline if the change is intentional.",
    );
  }
}
