/**
 * Pipeline unit tests against a fake language adapter — no tree-sitter,
 * pure contracts. The real-language integration path is covered by
 * scan-integration.test.ts.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { FileFacts, LanguageDescriptor } from "@priyanshu-dev0104/rie-contracts";
import { expectEdge, expectNode } from "@priyanshu-dev0104/rie-testkit";
import { afterEach, describe, expect, test } from "vitest";
import { runScan } from "../src/index.js";

/**
 * Fake language: files are line-oriented — `sym <name>` declares an exported
 * function, `imp <specifier>` imports.
 */
const fakeLanguage: LanguageDescriptor = {
  id: "fake",
  displayName: "Fake",
  extensions: [".fk"],
  grammarVersion: "fake@1",
  createAnalyzer: () => ({
    extractFacts(text: string, path: string): FileFacts {
      const symbols: FileFacts["symbols"] = [];
      const imports: FileFacts["imports"] = [];
      const lines = text.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]?.trim();
        if (!line) continue;
        const spanAt = { startLine: i + 1, startCol: 1, endLine: i + 1, endCol: line.length + 1 };
        if (line.startsWith("sym ")) {
          const name = line.slice(4);
          symbols.push({
            name,
            qualifiedName: name,
            kind: "function",
            visibility: "public",
            exported: true,
            span: spanAt,
          });
        } else if (line.startsWith("imp ")) {
          imports.push({ specifier: line.slice(4), importKind: "named", span: spanAt });
        }
      }
      return {
        path,
        languageId: "fake",
        parseStatus: "ok",
        loc: lines.length,
        symbols,
        imports,
        reExports: [],
        calls: [],
        heritage: [],
        references: [],
        diagnostics: [],
      };
    },
  }),
};

describe("pipeline (fake language)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  async function repoWith(files: Record<string, string>): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "rie-pipe-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content, "utf8");
    }
    return root;
  }

  test("builds the containment chain: Repository → Directory → File → Module → Symbol", async () => {
    const root = await repoWith({ "src/a.fk": "sym alpha\n" });
    const { graph, report } = await runScan({ path: root, languages: [fakeLanguage] });

    expect(report.ok).toBe(true);
    expect(report.files.discovered).toBe(1);
    expect(report.files.parsed).toBe(1);

    const repo = graph.nodes.find((n) => n.label === "Repository");
    expect(repo).toBeDefined();
    expectNode(graph.nodes, "dir:src", { label: "Directory" });
    expectNode(graph.nodes, "file:src/a.fk", { label: "File", kind: "source" });
    expectNode(graph.nodes, "mod:src/a.fk", { label: "Module", lang: "fake" });
    expectNode(graph.nodes, "sym:src/a.fk#alpha:function", { label: "Symbol", kind: "function" });

    expectEdge(graph.edges, repo?.id ?? "", "dir:src", "CONTAINS");
    expectEdge(graph.edges, "dir:src", "file:src/a.fk", "CONTAINS");
    expectEdge(graph.edges, "file:src/a.fk", "mod:src/a.fk", "CONTAINS");
    expectEdge(graph.edges, "mod:src/a.fk", "sym:src/a.fk#alpha:function", "DECLARES");
    expectEdge(graph.edges, "mod:src/a.fk", "sym:src/a.fk#alpha:function", "EXPORTS");
  });

  test("root-level files hang off the Repository node", async () => {
    const root = await repoWith({ "top.fk": "sym t\n" });
    const { graph } = await runScan({ path: root, languages: [fakeLanguage] });

    const repo = graph.nodes.find((n) => n.label === "Repository");
    expectEdge(graph.edges, repo?.id ?? "", "file:top.fk", "CONTAINS");
    expect(graph.nodes.filter((n) => n.label === "Directory")).toHaveLength(0);
  });

  test("resolves relative imports by probing registered extensions and index files", async () => {
    const root = await repoWith({
      "src/main.fk": "imp ./util\nimp ./nested\n",
      "src/util.fk": "sym helper\n",
      "src/nested/index.fk": "sym nested\n",
    });
    const { graph, report } = await runScan({ path: root, languages: [fakeLanguage] });

    expectEdge(graph.edges, "mod:src/main.fk", "mod:src/util.fk", "IMPORTS", {
      specifier: "./util",
      resolved: true,
    });
    expectEdge(graph.edges, "mod:src/main.fk", "mod:src/nested/index.fk", "IMPORTS", {
      specifier: "./nested",
      resolved: true,
    });
    expect(report.diagnostics.filter((d) => d.code === "RIE1401")).toHaveLength(0);
  });

  test("remaps a specifier's foreign extension onto registered ones", async () => {
    const root = await repoWith({
      "src/main.fk": "imp ./util.js\n",
      "src/util.fk": "sym helper\n",
    });
    const { graph } = await runScan({ path: root, languages: [fakeLanguage] });

    expectEdge(graph.edges, "mod:src/main.fk", "mod:src/util.fk", "IMPORTS", {
      specifier: "./util.js",
      resolved: true,
    });
  });

  test("an unresolvable relative import is a diagnostic, never a fabricated edge", async () => {
    const root = await repoWith({ "src/main.fk": "imp ./missing\n" });
    const { graph, report } = await runScan({ path: root, languages: [fakeLanguage] });

    expect(graph.edges.filter((e) => e.type === "IMPORTS")).toHaveLength(0);
    const diagnostic = report.diagnostics.find((d) => d.code === "RIE1401");
    expect(diagnostic?.severity).toBe("warning");
    expect(diagnostic?.file).toBe("src/main.fk");
  });

  test("duplicate imports of the same target collapse into one edge", async () => {
    const root = await repoWith({
      "src/main.fk": "imp ./util\nimp ./util.fk\n",
      "src/util.fk": "sym helper\n",
    });
    const { graph } = await runScan({ path: root, languages: [fakeLanguage] });

    expect(
      graph.edges.filter((e) => e.type === "IMPORTS" && e.dst === "mod:src/util.fk"),
    ).toHaveLength(1);
  });

  test("default excludes keep node_modules and .rie out of the graph", async () => {
    const root = await repoWith({
      "src/a.fk": "sym a\n",
      "node_modules/dep/x.fk": "sym hidden\n",
      ".rie/cache.fk": "sym hidden\n",
    });
    const { report } = await runScan({ path: root, languages: [fakeLanguage] });
    expect(report.files.discovered).toBe(1);
  });
});
