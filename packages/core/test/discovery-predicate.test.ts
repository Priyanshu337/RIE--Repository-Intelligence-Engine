/**
 * Filter parity (spec test 6): the watcher's event predicate and discovery
 * must agree. isExcludedPath is that single shared predicate; this table
 * pins its behavior against discovery's constants and matchesExclude.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import { isExcludedPath } from "../src/index.js";
import { discoverFiles } from "../src/pipeline/discovery.js";

describe("isExcludedPath", () => {
  const exclude = ["vendor/**", "**/*.gen.ts", "src/legacy/big.ts", "**/generated/**"];

  test.each([
    // [rel path, expected excluded?]
    ["src/app.ts", false],
    ["node_modules/x/index.js", true], // EXCLUDED_DIRS segment
    [".rie/graph.db", true], // .rie always ignored — prevents the rescan feedback loop
    [".git/HEAD", true],
    ["dist/out.js", true],
    ["coverage/lcov.info", true],
    ["a/b/node_modules/c.js", true], // nested excluded segment
    [".DS_Store", true], // EXCLUDED_FILES
    ["src/.DS_Store", true],
    ["vendor/lib.js", true], // exclude pattern: subtree
    ["vendor", true], // subtree root itself
    ["src/x.gen.ts", true], // exclude pattern: extension
    ["src/legacy/big.ts", true], // exclude pattern: exact
    ["src/legacy/small.ts", false],
    [".rieignore", false], // the ignore file itself is never ignored
    // framework/tooling output dirs (dogfooding Issue 2) — defaults, any depth
    [".next/server/chunks/1.js", true],
    ["apps/web/.next/static/x.js", true],
    [".nuxt/dist/x.mjs", true],
    [".svelte-kit/output/x.js", true],
    [".output/server/x.mjs", true],
    [".vercel/output/f.js", true],
    ["__pycache__/m.cpython-312.pyc", true],
    ["pkg/__pycache__/m.pyc", true],
    [".venv/lib/site.py", true],
    ["venv/bin/activate", true],
    [".pytest_cache/v/cache/x", true],
    [".mypy_cache/3.12/x.json", true],
    // near-misses: exclusion is whole-segment and byte-wise
    ["nexty/x.ts", false],
    ["src/.nextish/x.ts", false],
    ["convention/x.ts", false],
    [".NEXT/x.js", false],
    // deliberately NOT defaults — common real-source names (use config exclude or .rieignore)
    ["out/x.js", false],
    ["build/x.js", false],
    // **/name/** — any-depth segment form (v1.1), incl. root level and basename
    ["generated/x.ts", true],
    ["a/b/generated/x.ts", true],
    ["a/generated", true],
    ["regenerated/x.ts", false],
    ["a/generatedx/y.ts", false],
    ["a/Generated/x.ts", false],
  ])("%s → excluded=%s", (rel, expected) => {
    expect(isExcludedPath(rel, exclude)).toBe(expected);
  });

  test("no patterns: only built-in dir/file excludes apply", () => {
    expect(isExcludedPath("vendor/lib.js")).toBe(false);
    expect(isExcludedPath("node_modules/x.js")).toBe(true);
  });
});

describe("discoverFiles built-in excludes (walk level)", () => {
  async function writeTree(root: string, rels: string[]): Promise<void> {
    for (const rel of rels) {
      await mkdir(dirname(join(root, rel)), { recursive: true });
      await writeFile(join(root, rel), "export {};\n", "utf8");
    }
  }

  test("default-excluded subtrees are pruned, not enumerated", async () => {
    const root = await mkdtemp(join(tmpdir(), "rie-discovery-walk-"));
    try {
      await writeTree(root, [
        "src/a.ts",
        ".next/server/decoy.ts",
        ".next/standalone/nested/.next/deep.ts",
        "venv/lib/x.py",
        "__pycache__/m.pyc",
      ]);
      const result = await discoverFiles(root);
      expect(result.files.map((f) => f.path)).toEqual(["src/a.ts"]);
      expect(result.diagnostics).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("parity invariant: a path is discovered iff isExcludedPath rejects it", async () => {
    const root = await mkdtemp(join(tmpdir(), "rie-discovery-walk-"));
    const exclude = ["vendor/**", "**/*.gen.ts"];
    try {
      await writeTree(root, [
        "src/keep.ts",
        "src/x.gen.ts",
        "vendor/lib.js",
        ".next/server/decoy.ts",
      ]);
      const result = await discoverFiles(root, exclude);
      const paths = result.files.map((f) => f.path);
      expect(paths).toEqual(["src/keep.ts"]);
      for (const path of paths) {
        expect(isExcludedPath(path, exclude)).toBe(false);
      }
      for (const rel of ["vendor/lib.js", "src/x.gen.ts", ".next/server/decoy.ts"]) {
        expect(isExcludedPath(rel, exclude)).toBe(true);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
