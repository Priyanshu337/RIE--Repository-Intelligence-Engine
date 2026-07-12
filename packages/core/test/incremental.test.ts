/**
 * Incremental scanning (docs/05-KnowledgeGraph/IncrementalUpdates.md, ADR-009):
 * the cache must skip re-parsing unchanged files, the resulting graph must be
 * byte-identical to a cold scan of the same state ("incremental == cold"),
 * and the store delta must be proportional to the change.
 */
import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { FileFacts, GraphDelta, GraphStore, LanguageDescriptor, Node } from "@priyanshu-dev0104/rie-contracts";
import { SqliteGraphStore } from "@priyanshu-dev0104/rie-graph-store-sqlite";
import { afterEach, describe, expect, test } from "vitest";
import { runScan } from "../src/index.js";

/** fake language with a parse counter — proves work-skipping structurally */
function makeFakeLang(): { lang: LanguageDescriptor; parses: { count: number } } {
  const parses = { count: 0 };
  const lang: LanguageDescriptor = {
    id: "fake",
    displayName: "Fake",
    extensions: [".fk"],
    grammarVersion: "fake@1",
    createAnalyzer: () => ({
      extractFacts(text: string, path: string): FileFacts {
        parses.count++;
        const symbols: FileFacts["symbols"] = [];
        const imports: FileFacts["imports"] = [];
        const lines = text.split("\n");
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]?.trim();
          if (!line) continue;
          const at = { startLine: i + 1, startCol: 1, endLine: i + 1, endCol: line.length + 1 };
          if (line.startsWith("sym ")) {
            const name = line.slice(4);
            symbols.push({
              name,
              qualifiedName: name,
              kind: "function",
              visibility: "public",
              exported: true,
              span: at,
            });
          } else if (line.startsWith("imp ")) {
            imports.push({ specifier: line.slice(4), importKind: "named", span: at });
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
  return { lang, parses };
}

/** GraphStore wrapper recording applied deltas — observes delta ∝ change */
class RecordingStore implements GraphStore {
  readonly inner = new SqliteGraphStore();
  readonly deltas: GraphDelta[] = [];

  open: GraphStore["open"] = (opts) => this.inner.open(opts);
  close: GraphStore["close"] = () => this.inner.close();
  schemaVersion: GraphStore["schemaVersion"] = () => this.inner.schemaVersion();
  clear: GraphStore["clear"] = () => this.inner.clear();
  getNode: GraphStore["getNode"] = (id) => this.inner.getNode(id);
  findNodes: GraphStore["findNodes"] = (q) => this.inner.findNodes(q);
  neighbors: GraphStore["neighbors"] = (id, q) => this.inner.neighbors(id, q);
  traverse: GraphStore["traverse"] = (seeds, q) => this.inner.traverse(seeds, q);
  search: GraphStore["search"] = (text, q) => this.inner.search(text, q);
  dumpAll = () => this.inner.dumpAll();
  dumpIds = () => this.inner.dumpIds();

  applyDelta(delta: GraphDelta): Promise<void> {
    this.deltas.push(delta);
    return this.inner.applyDelta(delta);
  }
}

async function dumpStore(store: SqliteGraphStore): Promise<{ nodes: Node[]; edges: unknown[] }> {
  const nodes: Node[] = [];
  const edges: unknown[] = [];
  for await (const node of store.findNodes({})) {
    nodes.push(node);
    for await (const e of store.neighbors(node.id, { direction: "out" })) {
      edges.push(e);
    }
  }
  return { nodes, edges };
}

describe("incremental scanning", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  async function repo(files: Record<string, string>): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "rie-incr-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content, "utf8");
    }
    return root;
  }

  const START = {
    "src/a.fk": "sym alpha\nimp ./b\n",
    "src/b.fk": "sym beta\n",
    "src/deep/c.fk": "sym gamma\nimp ../b\n",
  };

  test("a second scan parses nothing and produces the identical graph", async () => {
    const { lang, parses } = makeFakeLang();
    const root = await repo(START);
    const cacheDir = join(root, ".rie", "cache");

    const first = await runScan({ path: root, languages: [lang], cacheDir });
    expect(first.report.incremental).toBe(false);
    expect(parses.count).toBe(3);

    const second = await runScan({ path: root, languages: [lang], cacheDir });
    expect(parses.count).toBe(3); // nothing re-parsed
    expect(second.report.incremental).toBe(true);
    expect(second.report.files.parsed).toBe(0);
    expect(second.report.files.changed).toBe(0);
    expect(second.report.graph.hash).toBe(first.report.graph.hash);
  });

  test("editing one file re-parses exactly that file; incremental == cold", async () => {
    const { lang, parses } = makeFakeLang();
    const root = await repo(START);
    const cacheDir = join(root, ".rie", "cache");
    await runScan({ path: root, languages: [lang], cacheDir });

    await writeFile(join(root, "src/b.fk"), "sym beta\nsym betaTwo\n", "utf8");
    const before = parses.count;
    const incremental = await runScan({ path: root, languages: [lang], cacheDir });
    expect(parses.count - before).toBe(1);
    expect(incremental.report.files.changed).toBe(1);

    // cold scan of an identical fresh copy must produce the identical graph
    const coldLang = makeFakeLang();
    const coldRoot = await repo({ ...START, "src/b.fk": "sym beta\nsym betaTwo\n" });
    const cold = await runScan({ path: coldRoot, languages: [coldLang.lang] });
    expect(incremental.report.graph.hash).toBe(cold.report.graph.hash);
    expect(incremental.graph.nodes.map((n) => n.id)).toEqual(cold.graph.nodes.map((n) => n.id));
  });

  test("adding and removing files converges to the cold graph (orphan dirs pruned)", async () => {
    const { lang } = makeFakeLang();
    const root = await repo(START);
    const cacheDir = join(root, ".rie", "cache");
    await runScan({ path: root, languages: [lang], cacheDir });

    await unlink(join(root, "src/deep/c.fk")); // removes the only file in src/deep
    await writeFile(join(root, "src/d.fk"), "sym delta\nimp ./a\n", "utf8");
    const incremental = await runScan({ path: root, languages: [lang], cacheDir });

    const coldLang = makeFakeLang();
    const coldRoot = await repo({
      "src/a.fk": START["src/a.fk"],
      "src/b.fk": START["src/b.fk"],
      "src/d.fk": "sym delta\nimp ./a\n",
    });
    const cold = await runScan({ path: coldRoot, languages: [coldLang.lang] });
    expect(incremental.report.graph.hash).toBe(cold.report.graph.hash);
    expect(incremental.graph.nodes.some((n) => n.id === "dir:src/deep")).toBe(false);
    expect(incremental.graph.nodes.some((n) => n.id === "file:src/deep/c.fk")).toBe(false);
  });

  test("reanalyzed lists exactly the paths analyzed this run (sorted), incremental only", async () => {
    const { lang } = makeFakeLang();
    const root = await repo(START);
    const cacheDir = join(root, ".rie", "cache");

    const cold = await runScan({ path: root, languages: [lang], cacheDir });
    expect(cold.report.files.reanalyzed).toBeUndefined();

    const warm = await runScan({ path: root, languages: [lang], cacheDir });
    expect(warm.report.files.reanalyzed).toEqual([]);

    await writeFile(join(root, "src/b.fk"), "sym beta\nsym betaTwo\n", "utf8");
    const oneEdit = await runScan({ path: root, languages: [lang], cacheDir });
    expect(oneEdit.report.files.reanalyzed).toEqual(["src/b.fk"]);

    await writeFile(join(root, "src/deep/c.fk"), "sym gamma\nsym gammaTwo\n", "utf8");
    await writeFile(join(root, "src/a.fk"), "sym alpha\nsym alphaTwo\n", "utf8");
    const twoEdits = await runScan({ path: root, languages: [lang], cacheDir });
    expect(twoEdits.report.files.reanalyzed).toEqual(["src/a.fk", "src/deep/c.fk"]);
  });

  test("a corrupt cache falls back to a correct cold scan", async () => {
    const { lang } = makeFakeLang();
    const root = await repo(START);
    const cacheDir = join(root, ".rie", "cache");
    const first = await runScan({ path: root, languages: [lang], cacheDir });

    await writeFile(join(cacheDir, "manifest.json"), "{ definitely not json", "utf8");
    const after = await runScan({ path: root, languages: [lang], cacheDir });
    expect(after.report.incremental).toBe(false);
    expect(after.report.graph.hash).toBe(first.report.graph.hash);
  });

  test("force re-parses everything and still produces the identical graph", async () => {
    const { lang, parses } = makeFakeLang();
    const root = await repo(START);
    const cacheDir = join(root, ".rie", "cache");
    const first = await runScan({ path: root, languages: [lang], cacheDir });

    const before = parses.count;
    const forced = await runScan({ path: root, languages: [lang], cacheDir, force: true });
    expect(parses.count - before).toBe(3);
    expect(forced.report.incremental).toBe(false);
    expect(forced.report.graph.hash).toBe(first.report.graph.hash);
  });

  test("store deltas are proportional to the change and converge to the cold store", async () => {
    const { lang } = makeFakeLang();
    const root = await repo(START);
    const cacheDir = join(root, ".rie", "cache");

    const store = new RecordingStore();
    await store.open({ path: ":memory:" });
    cleanups.push(() => store.close());

    await runScan({ path: root, languages: [lang], cacheDir, store });
    const coldDelta = store.deltas.at(-1);
    expect(coldDelta?.upsertNodes.length).toBeGreaterThan(5);

    await writeFile(join(root, "src/b.fk"), "sym beta\nsym betaTwo\n", "utf8");
    await runScan({ path: root, languages: [lang], cacheDir, store });
    const delta = store.deltas.at(-1);
    // upserts = the changed file's items + the shared layer (Repository/dirs/
    // cross-file imports) — never the unchanged files' symbols/structure
    expect(delta?.upsertNodes.length).toBeLessThanOrEqual(8);
    expect(delta?.upsertEdges.length).toBeLessThanOrEqual(12);
    expect(delta?.upsertNodes.length).toBeLessThan(coldDelta?.upsertNodes.length ?? 0);
    expect(delta?.deleteNodeIds.length).toBe(0);

    // the incrementally-updated store equals a cold store of the same state
    const coldLang = makeFakeLang();
    const coldRoot = await repo({ ...START, "src/b.fk": "sym beta\nsym betaTwo\n" });
    const coldStore = new SqliteGraphStore();
    await coldStore.open({ path: ":memory:" });
    cleanups.push(() => coldStore.close());
    await runScan({ path: coldRoot, languages: [coldLang.lang], store: coldStore });

    expect(await dumpStore(store.inner)).toEqual(await dumpStore(coldStore));
  });
});
