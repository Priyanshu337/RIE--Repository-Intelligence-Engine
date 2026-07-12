/**
 * Dogfooding Issue 4 acceptance: nested tsconfig path aliases resolve per
 * importing file (nearest-ancestor config with `extends` support), whether
 * the scan root is the monorepo root or the app itself — and an alias-only
 * edit invalidates the cache so the persisted store never keeps stale edges
 * (the incremental store-delta hazard).
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Edge } from "@priyanshu-dev0104/rie-contracts";
import { SqliteGraphStore } from "@priyanshu-dev0104/rie-graph-store-sqlite";
import { defaultLanguages } from "@priyanshu-dev0104/rie-lang-typescript";
import { afterEach, describe, expect, test } from "vitest";
import { runScan } from "../src/index.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function makeMonorepo(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "rie-nested-tsconfig-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const files: Record<string, string> = {
    "package.json": '{ "name": "mono" }\n',
    "tsconfig.base.json": '{ "compilerOptions": { "strict": true } }\n',
    "apps/web/tsconfig.json":
      '{ "extends": "../../tsconfig.base.json", "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }\n',
    "apps/web/src/lib.ts": "export const thing = 1;\n",
    "apps/web/src2/lib.ts": "export const thing = 2;\n",
    "apps/web/src/page.ts": 'import { thing } from "@/lib";\nexport const use = thing;\n',
  };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content, "utf8");
  }
  return root;
}

async function dumpEdges(store: SqliteGraphStore): Promise<Edge[]> {
  const edges: Edge[] = [];
  for await (const node of store.findNodes({})) {
    for await (const edge of store.neighbors(node.id, { direction: "out" })) {
      edges.push(edge as Edge);
    }
  }
  return edges;
}

describe("nested tsconfig aliases (integration)", () => {
  test("scanning the monorepo root resolves @/* per the app's own tsconfig", async () => {
    const root = await makeMonorepo();
    const { graph, report } = await runScan({ path: root, languages: defaultLanguages });

    expect(
      graph.edges.some(
        (e) =>
          e.type === "IMPORTS" &&
          e.src === "mod:apps/web/src/page.ts" &&
          e.dst === "mod:apps/web/src/lib.ts",
      ),
    ).toBe(true);
    expect(
      report.diagnostics.some((d) => d.code === "RIE1402" && d.message.includes("@/lib")),
    ).toBe(false);
  });

  test("scanning apps/web directly still resolves, reading the out-of-root extends target", async () => {
    const root = await makeMonorepo();
    const { graph, report } = await runScan({
      path: join(root, "apps", "web"),
      languages: defaultLanguages,
    });

    expect(
      graph.edges.some(
        (e) => e.type === "IMPORTS" && e.src === "mod:src/page.ts" && e.dst === "mod:src/lib.ts",
      ),
    ).toBe(true);
    expect(
      report.diagnostics.some((d) => d.code === "RIE1402" && d.message.includes("@/lib")),
    ).toBe(false);
  });

  test("an alias-only tsconfig edit invalidates the cache and refreshes stored edges", async () => {
    const root = await makeMonorepo();
    const cacheDir = join(root, ".rie", "cache");
    const store = new SqliteGraphStore();
    await store.open({ path: ":memory:" });
    cleanups.push(() => store.close());

    await runScan({ path: root, languages: defaultLanguages, cacheDir, store });
    const before = await dumpEdges(store);
    expect(
      before.some(
        (e) => e.src === "mod:apps/web/src/page.ts" && e.dst === "mod:apps/web/src/lib.ts",
      ),
    ).toBe(true);

    // flip ONLY the alias target — no source file changes
    await writeFile(
      join(root, "apps", "web", "tsconfig.json"),
      '{ "extends": "../../tsconfig.base.json", "compilerOptions": { "paths": { "@/*": ["./src2/*"] } } }\n',
      "utf8",
    );
    const second = await runScan({ path: root, languages: defaultLanguages, cacheDir, store });
    expect(second.report.incremental).toBe(false); // versionKey changed → cold

    const after = await dumpEdges(store);
    expect(
      after.some(
        (e) => e.src === "mod:apps/web/src/page.ts" && e.dst === "mod:apps/web/src2/lib.ts",
      ),
    ).toBe(true);
    expect(
      after.some(
        (e) => e.src === "mod:apps/web/src/page.ts" && e.dst === "mod:apps/web/src/lib.ts",
      ),
    ).toBe(false);
  });

  test("an untouched rescan stays incremental (index hash is deterministic)", async () => {
    const root = await makeMonorepo();
    const cacheDir = join(root, ".rie", "cache");
    await runScan({ path: root, languages: defaultLanguages, cacheDir });
    const second = await runScan({ path: root, languages: defaultLanguages, cacheDir });
    expect(second.report.incremental).toBe(true);
    expect(second.report.files.parsed).toBe(0);
  });
});
