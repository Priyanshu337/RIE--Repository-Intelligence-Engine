/**
 * .rieignore v1 (docs/06-Pipeline/RepositoryDiscovery.md): parse-level
 * normalization into the three matchesExclude forms; unsupported lines
 * warn (RIE1003) and are skipped; missing file is not an error.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { loadRieignore, parseRieignore } from "../src/index.js";

describe("parseRieignore", () => {
  test("skips blank lines and comments", () => {
    const result = parseRieignore("\n# a comment\n\n  \n");
    expect(result.patterns).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });

  test("normalizes 'dir/' to a subtree glob", () => {
    expect(parseRieignore("vendor/\n").patterns).toEqual(["vendor/**"]);
  });

  test("keeps 'dir/**' as-is", () => {
    expect(parseRieignore("generated/out/**\n").patterns).toEqual(["generated/out/**"]);
  });

  test("normalizes '*.ext' to an extension glob", () => {
    expect(parseRieignore("*.gen.ts\n").patterns).toEqual(["**/*.gen.ts"]);
  });

  test("keeps '**/*.ext' as-is", () => {
    expect(parseRieignore("**/*.min.js\n").patterns).toEqual(["**/*.min.js"]);
  });

  test("keeps an exact repo-relative path", () => {
    expect(parseRieignore("src/legacy/big.ts\n").patterns).toEqual(["src/legacy/big.ts"]);
  });

  test("warns RIE1003 on negation, mid-path wildcards, and starred dirs — and skips them", () => {
    const result = parseRieignore("!keep.ts\nsrc/*.ts\nsrc/*/\nvendor/\n");
    expect(result.patterns).toEqual(["vendor/**"]);
    expect(result.diagnostics).toHaveLength(3);
    for (const diagnostic of result.diagnostics) {
      expect(diagnostic.code).toBe("RIE1003");
      expect(diagnostic.severity).toBe("warning");
      expect(diagnostic.file).toBe(".rieignore");
    }
    // line numbers point at the offending lines
    expect(result.diagnostics[0]?.message).toContain(".rieignore:1");
    expect(result.diagnostics[1]?.message).toContain(".rieignore:2");
    expect(result.diagnostics[2]?.message).toContain(".rieignore:3");
  });
});

describe("loadRieignore", () => {
  test("missing file yields empty result, no diagnostics", async () => {
    const root = await mkdtemp(join(tmpdir(), "rie-rieignore-"));
    try {
      const result = await loadRieignore(root);
      expect(result.patterns).toEqual([]);
      expect(result.diagnostics).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("reads and parses <root>/.rieignore", async () => {
    const root = await mkdtemp(join(tmpdir(), "rie-rieignore-"));
    try {
      await writeFile(join(root, ".rieignore"), "# gen output\n*.gen.ts\nvendor/\n", "utf8");
      const result = await loadRieignore(root);
      expect(result.patterns).toEqual(["**/*.gen.ts", "vendor/**"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
