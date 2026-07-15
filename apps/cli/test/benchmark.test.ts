/**
 * `rie benchmark` (field report I12): the self-demonstrating pitch — print
 * how many tokens the bounded context bundle saves vs naively dumping every
 * parsed file. E2E via the built binary.
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { generateSyntheticRepo } from "@ri-engine/rie-testkit";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const execFileAsync = promisify(execFile);
const cliEntry = fileURLToPath(new URL("../dist/src/index.js", import.meta.url));

// the token-reduction claim only holds at realistic scale — a toy fixture's
// structured bundle is legitimately larger than its whole source dump
let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "rie-benchmark-"));
  await generateSyntheticRepo(root, { files: 60 });
}, 60_000);

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("rie benchmark (CLI)", () => {
  test("--json reports bundle < naive with a sane reduction, deterministically", async () => {
    const run = async () =>
      JSON.parse(
        (
          await execFileAsync("node", [
            cliEntry,
            "benchmark",
            root,
            "--for",
            "mod0030fn0",
            "--json",
          ])
        ).stdout,
      ) as { naiveTokens: number; bundleTokens: number; reductionPct: number };

    const first = await run();
    expect(first.naiveTokens).toBeGreaterThan(0);
    expect(first.bundleTokens).toBeGreaterThan(0);
    expect(first.bundleTokens).toBeLessThan(first.naiveTokens);
    expect(first.reductionPct).toBeGreaterThan(0);
    expect(first.reductionPct).toBeLessThanOrEqual(100);

    const second = await run();
    expect(second).toEqual(first);
  }, 120_000);

  test("human output names both sides and the reduction", async () => {
    const { stdout } = await execFileAsync("node", [cliEntry, "benchmark", root]);
    expect(stdout).toMatch(/naive context .*tokens/i);
    expect(stdout).toMatch(/rie context bundle/i);
    expect(stdout).toMatch(/reduction:\s+\d+(\.\d+)?%/);
  }, 120_000);
});
