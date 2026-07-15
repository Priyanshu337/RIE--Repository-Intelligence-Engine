/**
 * .rieignore v2 (docs/06-Pipeline/RepositoryDiscovery.md, ADR-014 + field
 * report I5): FULL gitignore syntax (negation, wildcards) passed through
 * verbatim, ancestor loading up to the .git boundary with pattern rebasing
 * (farthest-first so nearest rules win), per-source provenance, and
 * matched-nothing feedback. Only degenerate lines warn (RIE1003); a missing
 * file is not an error.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { defaultLanguages } from "@ri-engine/rie-lang-typescript";
import { afterEach, describe, expect, test } from "vitest";
import {
  loadRieignore,
  parseRieignore,
  rebaseRieignorePatterns,
  rieignoreSearchDirs,
  runScan,
} from "../src/index.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

/** temp tree builder: dirs end with "/", everything else is a file */
async function makeTree(entries: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "rie-rieignore-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  for (const [path, content] of Object.entries(entries)) {
    if (path.endsWith("/")) {
      await mkdir(join(root, path), { recursive: true });
    } else {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content, "utf8");
    }
  }
  return root;
}

describe("parseRieignore (gitignore passthrough)", () => {
  test("skips blank lines and comments", () => {
    const result = parseRieignore("\n# a comment\n\n  \n");
    expect(result.patterns).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });

  test("gitignore lines pass through verbatim", () => {
    expect(parseRieignore("vendor/\n").patterns).toEqual(["vendor/"]);
    expect(parseRieignore("vendor\n").patterns).toEqual(["vendor"]);
    expect(parseRieignore("/dist/\n").patterns).toEqual(["/dist/"]);
    expect(parseRieignore("apps/web/.next/\n").patterns).toEqual(["apps/web/.next/"]);
    expect(parseRieignore("*.gen.ts\n").patterns).toEqual(["*.gen.ts"]);
    expect(parseRieignore("**/*.min.js\n").patterns).toEqual(["**/*.min.js"]);
    expect(parseRieignore("**/.next/**\n").patterns).toEqual(["**/.next/**"]);
  });

  test("negation and mid-path wildcards are now supported (field report I5)", () => {
    const result = parseRieignore("!keep.ts\nsrc/*.ts\nsrc/*/\n**/a/b/**\n**/*.x/**\n");
    expect(result.patterns).toEqual(["!keep.ts", "src/*.ts", "src/*/", "**/a/b/**", "**/*.x/**"]);
    expect(result.diagnostics).toEqual([]);
  });

  test("warns RIE1003 only on degenerate lines and skips them", () => {
    const result = parseRieignore("/\n!\nvendor/\n");
    expect(result.patterns).toEqual(["vendor/"]);
    expect(result.diagnostics).toHaveLength(2);
    for (const diagnostic of result.diagnostics) {
      expect(diagnostic.code).toBe("RIE1003");
      expect(diagnostic.severity).toBe("warning");
      expect(diagnostic.file).toBe(".rieignore");
    }
    expect(result.diagnostics[0]?.message).toContain(".rieignore:1");
    expect(result.diagnostics[1]?.message).toContain(".rieignore:2");
  });

  test("a source label stamps provenance into RIE1003 diagnostics", () => {
    const result = parseRieignore("!\n", { sourceLabel: "../.rieignore" });
    expect(result.diagnostics[0]?.file).toBe("../.rieignore");
    expect(result.diagnostics[0]?.message).toContain("../.rieignore:1");
  });
});

describe("rebaseRieignorePatterns", () => {
  test("prefix '' is the identity", () => {
    const result = rebaseRieignorePatterns(["**/.next/**", "a/b/**", "a.ts"], "");
    expect(result.patterns).toEqual(["**/.next/**", "a/b/**", "a.ts"]);
    expect(result.coversRoot).toEqual([]);
  });

  test("any-depth patterns pass through unchanged", () => {
    const result = rebaseRieignorePatterns(["**/.next/**", "**/*.gen.ts"], "apps/web");
    expect(result.patterns).toEqual(["**/.next/**", "**/*.gen.ts"]);
  });

  test("anchored patterns inside the scan root are rebased to root-anchored", () => {
    const result = rebaseRieignorePatterns(["apps/web/generated/**", "apps/web/a.ts"], "apps/web");
    expect(result.patterns).toEqual(["/generated/**", "/a.ts"]);
  });

  test("negated anchored patterns keep their negation when rebased", () => {
    const result = rebaseRieignorePatterns(["!apps/web/keep.ts"], "apps/web");
    expect(result.patterns).toEqual(["!/keep.ts"]);
  });

  test("anchored patterns outside the scan root are dropped silently", () => {
    const result = rebaseRieignorePatterns(["packages/x/**", "other/a.ts"], "apps/web");
    expect(result.patterns).toEqual([]);
    expect(result.coversRoot).toEqual([]);
  });

  test("subtree patterns covering the whole scan root are dropped and reported", () => {
    const result = rebaseRieignorePatterns(["apps/**", "apps/web/**"], "apps/web");
    expect(result.patterns).toEqual([]);
    expect(result.coversRoot).toEqual(["apps/**", "apps/web/**"]);
  });
});

describe("rieignoreSearchDirs (ancestor walk)", () => {
  test("walks up to and including the nearest .git boundary, nearest-first", async () => {
    const root = await makeTree({ ".git/": "", "apps/web/": "" });
    const dirs = await rieignoreSearchDirs(join(root, "apps", "web"));
    expect(dirs).toEqual([join(root, "apps", "web"), join(root, "apps"), root]);
  });

  test("a .git FILE (worktree) is a boundary too", async () => {
    const root = await makeTree({ ".git": "gitdir: elsewhere\n", "apps/web/": "" });
    const dirs = await rieignoreSearchDirs(join(root, "apps", "web"));
    expect(dirs).toEqual([join(root, "apps", "web"), join(root, "apps"), root]);
  });

  test("without a .git boundary only the scan root is consulted", async () => {
    const root = await makeTree({ "apps/web/": "" });
    const dirs = await rieignoreSearchDirs(join(root, "apps", "web"));
    expect(dirs).toEqual([join(root, "apps", "web")]);
  });
});

describe("loadRieignore (multi-file)", () => {
  test("missing files yield an empty result, no diagnostics, no sources", async () => {
    const root = await makeTree({});
    const result = await loadRieignore(root);
    expect(result.patterns).toEqual([]);
    expect(result.diagnostics).toEqual([]);
    expect(result.sources).toEqual([]);
  });

  test("reads and parses <root>/.rieignore verbatim", async () => {
    const root = await makeTree({ ".rieignore": "# gen output\n*.gen.ts\nvendor/\n" });
    const result = await loadRieignore(root);
    expect(result.patterns).toEqual(["*.gen.ts", "vendor/"]);
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]?.displayPath).toBe(".rieignore");
    expect(result.sources[0]?.patternCount).toBe(2);
  });

  test("the cortex scenario: a root .rieignore applies when scanning a subdirectory", async () => {
    const root = await makeTree({ ".git/": "", ".rieignore": ".next/\n", "apps/web/": "" });
    const result = await loadRieignore(join(root, "apps", "web"));
    expect(result.patterns).toContain(".next/");
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]?.displayPath).toBe("../../.rieignore");
    expect(result.sources[0]?.sourcePath).toBe(join(root, ".rieignore"));
  });

  test("files above the .git boundary are not consulted", async () => {
    const outer = await makeTree({
      ".rieignore": "outer/\n",
      "repo/.git/": "",
      "repo/.rieignore": "inner/\n",
      "repo/apps/web/": "",
    });
    const result = await loadRieignore(join(outer, "repo", "apps", "web"));
    expect(result.patterns).toEqual(["inner/"]);
    expect(result.sources.map((s) => s.displayPath)).toEqual(["../../.rieignore"]);
  });

  test("without a .git boundary an ancestor .rieignore is ignored", async () => {
    const root = await makeTree({ ".rieignore": "nope/\n", "apps/web/": "" });
    const result = await loadRieignore(join(root, "apps", "web"));
    expect(result.patterns).toEqual([]);
    expect(result.sources).toEqual([]);
  });

  test("multiple levels union farthest-first (nearest rules win) with nearest-first provenance", async () => {
    const root = await makeTree({
      ".git/": "",
      ".rieignore": "a/\n!\n",
      "apps/.rieignore": "b/\n",
      "apps/web/.rieignore": "c/\n",
    });
    const result = await loadRieignore(join(root, "apps", "web"));
    // farthest-first accumulation: gitignore is last-rule-wins, so the
    // nearest file's patterns land last and take precedence
    expect(result.patterns).toEqual(["a/", "b/", "c/"]);
    expect(result.sources.map((s) => s.displayPath)).toEqual([
      ".rieignore",
      "../.rieignore",
      "../../.rieignore",
    ]);
    // RIE1003 provenance names the declaring file (degenerate "!" line)
    const bad = result.diagnostics.find((d) => d.code === "RIE1003");
    expect(bad?.file).toBe("../../.rieignore");
    expect(bad?.message).toContain("../../.rieignore:2");
  });

  test("a nearer negation overrides an ancestor exclude end-to-end", async () => {
    const root = await makeTree({
      ".git/": "",
      ".rieignore": "keep/\n",
      "apps/web/.rieignore": "!keep/\n",
      "apps/web/keep/a.ts": "export const kept = 1;\n",
    });
    const { graph } = await runScan({
      path: join(root, "apps", "web"),
      languages: defaultLanguages,
    });
    expect(graph.nodes.map((n) => n.id)).toContain("file:keep/a.ts");
  });

  test("an ancestor pattern covering the scan root becomes an RIE1006 info", async () => {
    const root = await makeTree({ ".git/": "", ".rieignore": "/apps/\n", "apps/web/": "" });
    const result = await loadRieignore(join(root, "apps", "web"));
    expect(result.patterns).toEqual([]);
    const info = result.diagnostics.find((d) => d.code === "RIE1006");
    expect(info?.severity).toBe("info");
    expect(info?.message).toContain("entire scan root");
    expect(info?.file).toBe("../../.rieignore");
  });
});

describe("runScan honors .rieignore", () => {
  async function makeRepo(): Promise<string> {
    const root = await makeTree({
      "src/a.ts": "export function keep(): number {\n  return 1;\n}\n",
      "src/b.gen.ts": "export function drop(): number {\n  return 2;\n}\n",
    });
    return root;
  }

  test("cold scan: ignored files never enter the graph", async () => {
    const root = await makeRepo();
    await writeFile(join(root, ".rieignore"), "*.gen.ts\n", "utf8");
    const { graph } = await runScan({ path: root, languages: defaultLanguages });
    const ids = graph.nodes.map((n) => n.id);
    expect(ids).toContain("file:src/a.ts");
    expect(ids).not.toContain("file:src/b.gen.ts");
  });

  test("incremental scan: adding a pattern removes the file's nodes", async () => {
    const root = await makeRepo();
    const cacheDir = join(root, ".rie", "cache");
    const first = await runScan({ path: root, languages: defaultLanguages, cacheDir });
    expect(first.graph.nodes.map((n) => n.id)).toContain("file:src/b.gen.ts");

    await writeFile(join(root, ".rieignore"), "src/b.gen.ts\n", "utf8");
    const second = await runScan({ path: root, languages: defaultLanguages, cacheDir });
    const ids = second.graph.nodes.map((n) => n.id);
    expect(ids).toContain("file:src/a.ts");
    expect(ids).not.toContain("file:src/b.gen.ts");
  });

  test("degenerate lines surface as RIE1003 warnings in the run report", async () => {
    const root = await makeRepo();
    await writeFile(join(root, ".rieignore"), "!\n*.gen.ts\n", "utf8");
    const { report } = await runScan({ path: root, languages: defaultLanguages });
    expect(report.diagnostics.some((d) => d.code === "RIE1003")).toBe(true);
  });

  test("cortex e2e: a root .rieignore excludes subtree noise when scanning apps/web", async () => {
    const root = await makeTree({
      ".git/": "",
      ".rieignore": "generated/\n.next/\n",
      "apps/web/src/a.ts": "export const keep = 1;\n",
      "apps/web/generated/decoy.ts": "export const drop = 1;\n",
      "apps/web/.next/decoy2.ts": "export const drop = 2;\n",
    });
    const { graph, report } = await runScan({
      path: join(root, "apps", "web"),
      languages: defaultLanguages,
    });
    const ids = graph.nodes.map((n) => n.id);
    expect(ids).toContain("file:src/a.ts");
    expect(ids).not.toContain("file:generated/decoy.ts");
    expect(ids).not.toContain("file:.next/decoy2.ts");
    expect(report.diagnostics.some((d) => d.code === "RIE1005")).toBe(false);
  });

  test("a .rieignore whose patterns match nothing gets an RIE1005 info", async () => {
    const root = await makeRepo();
    await writeFile(join(root, ".rieignore"), "nomatch/\n", "utf8");
    const { report } = await runScan({ path: root, languages: defaultLanguages });
    const info = report.diagnostics.find((d) => d.code === "RIE1005");
    expect(info?.severity).toBe("info");
    expect(info?.file).toBe(".rieignore");
    expect(info?.message).toContain("1 pattern(s)");
  });

  test("RIE1005 is attributed per source file", async () => {
    const root = await makeTree({
      ".git/": "",
      ".rieignore": "nomatch/\n",
      "apps/web/.rieignore": "*.gen.ts\n",
      "apps/web/src/a.ts": "export const keep = 1;\n",
      "apps/web/src/b.gen.ts": "export const drop = 1;\n",
    });
    const { report } = await runScan({
      path: join(root, "apps", "web"),
      languages: defaultLanguages,
    });
    const infos = report.diagnostics.filter((d) => d.code === "RIE1005");
    expect(infos).toHaveLength(1);
    expect(infos[0]?.file).toBe("../../.rieignore");
  });

  test("patterns naming a built-in default dir are exempt from RIE1005", async () => {
    const root = await makeRepo();
    await writeFile(join(root, ".rieignore"), ".next/\n", "utf8");
    const { report } = await runScan({ path: root, languages: defaultLanguages });
    expect(report.diagnostics.some((d) => d.code === "RIE1005")).toBe(false);
  });

  test("a covers-root ancestor pattern reports RIE1006 and the scan proceeds", async () => {
    const root = await makeTree({
      ".git/": "",
      ".rieignore": "/apps/\n",
      "apps/web/src/a.ts": "export const keep = 1;\n",
    });
    const { graph, report } = await runScan({
      path: join(root, "apps", "web"),
      languages: defaultLanguages,
    });
    expect(report.diagnostics.some((d) => d.code === "RIE1006")).toBe(true);
    expect(graph.nodes.map((n) => n.id)).toContain("file:src/a.ts");
  });

  test("empty or comments-only .rieignore files stay silent", async () => {
    const root = await makeRepo();
    await writeFile(join(root, ".rieignore"), "# nothing to see\n\n", "utf8");
    const { report } = await runScan({ path: root, languages: defaultLanguages });
    expect(report.diagnostics.some((d) => ["RIE1003", "RIE1005", "RIE1006"].includes(d.code))).toBe(
      false,
    );
  });

  test("editing an ancestor .rieignore invalidates the cache (versionKey)", async () => {
    const root = await makeTree({
      ".git/": "",
      "apps/web/src/a.ts": "export const keep = 1;\n",
      "apps/web/src/b.gen.ts": "export const drop = 1;\n",
    });
    const scanRoot = join(root, "apps", "web");
    const cacheDir = join(scanRoot, ".rie", "cache");
    const first = await runScan({ path: scanRoot, languages: defaultLanguages, cacheDir });
    expect(first.graph.nodes.map((n) => n.id)).toContain("file:src/b.gen.ts");

    await writeFile(join(root, ".rieignore"), "*.gen.ts\n", "utf8");
    const second = await runScan({ path: scanRoot, languages: defaultLanguages, cacheDir });
    const ids = second.graph.nodes.map((n) => n.id);
    expect(ids).toContain("file:src/a.ts");
    expect(ids).not.toContain("file:src/b.gen.ts");
  });
});
