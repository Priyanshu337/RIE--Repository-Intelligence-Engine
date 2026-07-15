import { describe, expect, it } from "vitest";
import { createIgnoreMatcher } from "../src/pipeline/rieignore.js";

describe("gitignore-compatible matching (field report I5)", () => {
  const m = (patterns: string[]) => createIgnoreMatcher({ rieignorePatterns: patterns });

  it(".next/ matches at ANY depth like gitignore", () => {
    const match = m([".next/"]);
    expect(match("apps/web/.next/standalone/server.js", false)).toBe(true);
    expect(match(".next/cache/x.js", false)).toBe(true);
    expect(match("apps/web/next.config.ts", false)).toBe(false);
  });

  it("supports negation", () => {
    const match = m(["logs/*.log", "!logs/keep.log"]);
    expect(match("logs/junk.log", false)).toBe(true);
    expect(match("logs/keep.log", false)).toBe(false);
  });

  it("negation can re-include a soft default", () => {
    const withDefault = m([]);
    expect(withDefault("out/index.html", false)).toBe(true);
    const reIncluded = m(["!out/"]);
    expect(reIncluded("out/index.html", false)).toBe(false);
  });

  it("hard excludes (node_modules, .git, .rie) cannot be re-included", () => {
    const match = m(["!node_modules/", "!.rie/"]);
    expect(match("node_modules/lodash/index.js", false)).toBe(true);
    expect(match("apps/web/.rie/graph.db", false)).toBe(true);
  });

  it("default excludes cover other tools' output and build-info", () => {
    const match = m([]);
    for (const p of [
      "graphify-out/data.json",
      "apps/web/.rie/graph.db",
      ".cache/x",
      "packages/core/dist/tsconfig.tsbuildinfo",
      "apps/web/out/index.html",
      "services/api/build/main.js",
      ".DS_Store",
    ]) {
      expect(match(p, false), p).toBe(true);
    }
    expect(match("src/output-formatter.ts", false)).toBe(false);
  });

  it("gitignore patterns are honored, and .rieignore negation overrides them", () => {
    const match = createIgnoreMatcher({
      rieignorePatterns: ["!src/api.generated.ts"],
      gitignorePatterns: ["*.generated.ts"],
    });
    expect(match("src/other.generated.ts", false)).toBe(true);
    expect(match("src/api.generated.ts", false)).toBe(false);
  });

  it("directory-only patterns match dirs, not same-named files", () => {
    const match = m(["vendor/"]);
    expect(match("vendor", true)).toBe(true);
    expect(match("vendor", false)).toBe(false);
  });

  it("mid-path wildcards work", () => {
    const match = m(["src/**/__snapshots__/"]);
    expect(match("src/a/b/__snapshots__/x.snap", false)).toBe(true);
    expect(match("src/__snapshots__/y.snap", false)).toBe(true);
  });
});
