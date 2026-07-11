/**
 * .rieignore v1 (docs/06-Pipeline/RepositoryDiscovery.md): parse-level
 * normalization into the three matchesExclude forms; unsupported lines
 * warn (RIE1003) and are skipped; missing file is not an error.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultLanguages } from "@rie/lang-typescript";
import { describe, expect, test } from "vitest";
import { loadRieignore, parseRieignore, runScan } from "../src/index.js";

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

describe("runScan honors .rieignore", () => {
  async function makeRepo(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "rie-rieignore-scan-"));
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(
      join(root, "src", "a.ts"),
      "export function keep(): number {\n  return 1;\n}\n",
      "utf8",
    );
    await writeFile(
      join(root, "src", "b.gen.ts"),
      "export function drop(): number {\n  return 2;\n}\n",
      "utf8",
    );
    return root;
  }

  test("cold scan: ignored files never enter the graph", async () => {
    const root = await makeRepo();
    try {
      await writeFile(join(root, ".rieignore"), "*.gen.ts\n", "utf8");
      const { graph } = await runScan({ path: root, languages: defaultLanguages });
      const ids = graph.nodes.map((n) => n.id);
      expect(ids).toContain("file:src/a.ts");
      expect(ids).not.toContain("file:src/b.gen.ts");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("incremental scan: adding a pattern removes the file's nodes", async () => {
    const root = await makeRepo();
    const cacheDir = join(root, ".rie", "cache");
    try {
      const first = await runScan({ path: root, languages: defaultLanguages, cacheDir });
      expect(first.graph.nodes.map((n) => n.id)).toContain("file:src/b.gen.ts");

      await writeFile(join(root, ".rieignore"), "src/b.gen.ts\n", "utf8");
      const second = await runScan({ path: root, languages: defaultLanguages, cacheDir });
      const ids = second.graph.nodes.map((n) => n.id);
      expect(ids).toContain("file:src/a.ts");
      expect(ids).not.toContain("file:src/b.gen.ts");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("unsupported lines surface as RIE1003 warnings in the run report", async () => {
    const root = await makeRepo();
    try {
      await writeFile(join(root, ".rieignore"), "!nope.ts\n", "utf8");
      const { report } = await runScan({ path: root, languages: defaultLanguages });
      expect(report.diagnostics.some((d) => d.code === "RIE1003")).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
