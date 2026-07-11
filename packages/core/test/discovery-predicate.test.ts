/**
 * Filter parity (spec test 6): the watcher's event predicate and discovery
 * must agree. isExcludedPath is that single shared predicate; this table
 * pins its behavior against discovery's constants and matchesExclude.
 */
import { describe, expect, test } from "vitest";
import { isExcludedPath } from "../src/index.js";

describe("isExcludedPath", () => {
  const exclude = ["vendor/**", "**/*.gen.ts", "src/legacy/big.ts"];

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
  ])("%s → excluded=%s", (rel, expected) => {
    expect(isExcludedPath(rel, exclude)).toBe(expected);
  });

  test("no patterns: only built-in dir/file excludes apply", () => {
    expect(isExcludedPath("vendor/lib.js")).toBe(false);
    expect(isExcludedPath("node_modules/x.js")).toBe(true);
  });
});
