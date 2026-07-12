/**
 * Full-pipeline integration over the ts-small fixture with the real
 * TypeScript/JavaScript adapters and the SQLite store (both composed here
 * exactly as the CLI composition root does). The labeled edge expectations
 * below are the M2 accuracy gate: every asserted edge was hand-verified
 * against the fixture source (Milestones.md M2).
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Edge } from "@priyanshu-dev0104/rie-contracts";
import { SqliteGraphStore } from "@priyanshu-dev0104/rie-graph-store-sqlite";
import { defaultLanguages } from "@priyanshu-dev0104/rie-lang-typescript";
import { expectGoldenMatch, loadFixture } from "@priyanshu-dev0104/rie-testkit";
import { describe, expect, test } from "vitest";
import { runScan } from "../src/index.js";

const GOLDEN_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "fixtures",
  "goldens",
);

function edge(edges: Edge[], type: string, src: string, dst: string): Edge | undefined {
  return edges.find((e) => e.type === type && e.src === src && e.dst === dst);
}

describe("runScan on ts-small (integration)", () => {
  test("produces the golden graph", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      const { graph } = await runScan({ path: fixture.root, languages: defaultLanguages });
      const serialized = `${JSON.stringify(graph, null, 2)}\n`;
      expectGoldenMatch(serialized, "ts-small", "graph", { dir: GOLDEN_DIR });
    } finally {
      await fixture.cleanup();
    }
  });

  test("reports honest counts and fail-soft diagnostics", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      const { graph, report } = await runScan({ path: fixture.root, languages: defaultLanguages });

      expect(report.ok).toBe(true);
      expect(report.files.discovered).toBe(17);
      // 12 .ts + 1 .js are analyzable; package.json, tsconfig.json, README.md, data/config.json are not
      expect(report.files.parsed).toBe(13);
      expect(report.files.skipped).toBe(4);

      // wip.ts has a syntax error → partial parse, never an abort
      expect(report.diagnostics.some((d) => d.code === "RIE1301" && d.file === "src/wip.ts")).toBe(
        true,
      );
      // broken.ts imports a nonexistent module → diagnostic, no fabricated edge
      expect(
        report.diagnostics.some((d) => d.code === "RIE1401" && d.file === "src/broken.ts"),
      ).toBe(true);
      expect(graph.edges.some((e) => e.src === "mod:src/broken.ts" && e.type === "IMPORTS")).toBe(
        false,
      );

      expect(report.graph.nodes).toBe(graph.nodes.length);
      expect(report.graph.edges).toBe(graph.edges.length);
    } finally {
      await fixture.cleanup();
    }
  });

  test("labeled edge expectations hold (M2 accuracy gate)", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      const { graph } = await runScan({ path: fixture.root, languages: defaultLanguages });
      const edges = graph.edges;

      // --- module imports (including the .js → .ts remap and type-only)
      expect(edge(edges, "IMPORTS", "mod:src/app.ts", "mod:src/auth/service.ts")).toBeDefined();
      expect(edge(edges, "IMPORTS", "mod:src/legacy.js", "mod:src/util/format.ts")).toBeDefined();
      // resolved through the tsconfig "@models/*" alias, type-only
      expect(
        edge(edges, "IMPORTS", "mod:src/auth/service.ts", "mod:src/models/user.ts")?.props,
      ).toMatchObject({ importKind: "typeOnly", specifier: "@models/user" });
      // re-exports are module dependencies: index.ts → app.ts / models/user.ts
      expect(edge(edges, "IMPORTS", "mod:src/index.ts", "mod:src/app.ts")).toBeDefined();
      expect(edge(edges, "IMPORTS", "mod:src/index.ts", "mod:src/models/user.ts")).toBeDefined();

      // --- packages: node builtin + manifest-declared external
      expect(edge(edges, "IMPORTS", "mod:src/auth/crypto.ts", "pkg:node:crypto")).toBeDefined();
      const lodash = graph.nodes.find((n) => n.id === "pkg:lodash@^4.17.21");
      expect(lodash?.props).toMatchObject({ external: true, version: "^4.17.21" });

      // --- calls
      const importedCall = edge(
        edges,
        "CALLS",
        "sym:src/auth/service.ts#AuthService.login:method",
        "sym:src/auth/crypto.ts#hashPassword:function",
      );
      expect(importedCall?.props).toMatchObject({ resolved: true });
      expect(importedCall?.props?.confidence).toBeUndefined(); // import-bound = full confidence

      const thisCall = edge(
        edges,
        "CALLS",
        "sym:src/auth/service.ts#AuthService.login:method",
        "sym:src/auth/service.ts#AuthService.validate:method",
      );
      expect(thisCall?.props?.confidence).toBeCloseTo(0.95);

      // this.log.info → unique method info on the imported Logger
      const heuristicCall = edge(
        edges,
        "CALLS",
        "sym:src/app.ts#App.run:method",
        "sym:src/util/logger.ts#Logger.info:method",
      );
      expect(heuristicCall?.props?.confidence).toBeCloseTo(0.7);

      // overloaded pad: formatDate calls the base overload id
      expect(
        edge(
          edges,
          "CALLS",
          "sym:src/util/format.ts#formatDate:function",
          "sym:src/util/format.ts#pad:function",
        ),
      ).toBeDefined();

      // JS file participates in the call graph
      expect(
        edge(
          edges,
          "CALLS",
          "sym:src/legacy.js#legacyReport:function",
          "sym:src/util/format.ts#formatDate:function",
        ),
      ).toBeDefined();

      // --- instantiation + re-export chain: boot() news App through ./index
      expect(
        edge(edges, "INSTANTIATES", "sym:src/boot.ts#boot:function", "sym:src/app.ts#App:class"),
      ).toBeDefined();
      expect(
        edge(
          edges,
          "INSTANTIATES",
          "sym:src/boot.ts#boot:function",
          "sym:src/util/logger.ts#Logger:class",
        ),
      ).toBeDefined();

      // --- hierarchy
      expect(
        edge(
          edges,
          "EXTENDS",
          "sym:src/models/account.ts#Account:class",
          "sym:src/models/base.ts#Entity:class",
        ),
      ).toBeDefined();
      expect(
        edge(
          edges,
          "IMPLEMENTS",
          "sym:src/models/account.ts#Account:class",
          "sym:src/models/base.ts#Auditable:interface",
        ),
      ).toBeDefined();

      // --- references: type-only User annotation inside login
      expect(
        edge(
          edges,
          "REFERENCES",
          "sym:src/auth/service.ts#AuthService.login:method",
          "sym:src/models/user.ts#User:interface",
        ),
      ).toBeDefined();

      // --- must-NOT-exist: honest absences
      // module-level call in index.ts has no enclosing symbol → no CALLS edge
      expect(edges.some((e) => e.type === "CALLS" && e.src === "mod:src/index.ts")).toBe(false);
      // nothing ever resolves into the broken import
      expect(edges.some((e) => e.dst.includes("does-not-exist"))).toBe(false);
      // console.log inside Logger is an unknown global — never fabricated
      expect(
        edges.some((e) => e.type === "CALLS" && e.src.startsWith("sym:src/util/logger.ts")),
      ).toBe(false);
    } finally {
      await fixture.cleanup();
    }
  });

  test("persists the graph through an injected GraphStore", async () => {
    const fixture = await loadFixture("ts-small");
    const store = new SqliteGraphStore();
    try {
      await store.open({ path: ":memory:" });
      const { report } = await runScan({
        path: fixture.root,
        languages: defaultLanguages,
        store,
      });

      const stats = store.stats();
      expect(stats.totalNodes).toBe(report.graph.nodes);
      expect(stats.totalEdges).toBe(report.graph.edges);
      expect(stats.nodesByLabel.Repository).toBe(1);
      expect(await store.getNode("mod:src/app.ts")).toBeDefined();
    } finally {
      await store.close();
      await fixture.cleanup();
    }
  });
});
