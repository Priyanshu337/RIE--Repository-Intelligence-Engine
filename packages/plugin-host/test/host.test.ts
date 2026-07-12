/**
 * Plugin host lifecycle (PluginArchitecture.md, ADR-010): apiVersion
 * compatibility, capability gating, hook order, failure isolation, gated
 * repo reads, and path-confined artifact writes.
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GraphDelta, Output, RiePlugin, RunContext } from "@priyanshu-dev0104/rie-contracts";
import { SqliteGraphStore } from "@priyanshu-dev0104/rie-graph-store-sqlite";
import { afterEach, describe, expect, test } from "vitest";
import { runPlugins, semverSatisfies } from "../src/index.js";

const EMPTY: GraphDelta = {
  upsertNodes: [{ id: "repo:x", label: "Repository", name: "x" }],
  upsertEdges: [],
  deleteNodeIds: [],
  deleteEdgeIds: [],
  fileScope: [],
};

function output(pluginName: string, path = "out.txt"): Output {
  return {
    pluginName,
    schemaId: "report/v1",
    schemaVersion: "1.0.0",
    deterministic: true,
    artifacts: [{ path, content: `from ${pluginName}` }],
  };
}

function plugin(name: string, overrides: Partial<RiePlugin> = {}): RiePlugin {
  return {
    name,
    apiVersion: "^0.3.0",
    capabilities: ["readGraph", "writeOutput"],
    outputs: [{ schemaId: "report/v1" }],
    generate: () => output(name),
    ...overrides,
  };
}

describe("semverSatisfies", () => {
  test("pre-1.0 carets pin the minor; post-1.0 carets pin the major", () => {
    expect(semverSatisfies("0.3.0", "^0.3.0")).toBe(true);
    expect(semverSatisfies("0.3.9", "^0.3.0")).toBe(true);
    expect(semverSatisfies("0.4.0", "^0.3.0")).toBe(false);
    expect(semverSatisfies("1.2.3", "^1.0.0")).toBe(true);
    expect(semverSatisfies("2.0.0", "^1.0.0")).toBe(false);
    expect(semverSatisfies("0.3.0", "*")).toBe(true);
    expect(semverSatisfies("0.3.0", "0.3.0")).toBe(true);
    expect(semverSatisfies("0.3.1", "0.3.0")).toBe(false);
  });
});

describe("runPlugins", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.();
  });

  async function setup() {
    const store = new SqliteGraphStore();
    await store.open({ path: ":memory:" });
    await store.applyDelta(EMPTY);
    cleanups.push(() => store.close());
    const cwd = await mkdtemp(join(tmpdir(), "rie-host-"));
    cleanups.push(() => rm(cwd, { recursive: true, force: true }));
    return { store, cwd };
  }

  test("runs multiple plugins over one graph and returns their outputs (PG-3)", async () => {
    const { store, cwd } = await setup();
    const result = await runPlugins({
      store,
      cwd,
      plugins: [
        plugin("one", { generate: () => output("one", "one.txt") }),
        plugin("two", { generate: () => output("two", "two.txt") }),
      ],
    });
    expect(result.outputs.map((o) => o.pluginName)).toEqual(["one", "two"]);
    expect(result.results.one?.ok).toBe(true);
    expect(result.results.two?.ok).toBe(true);
  });

  test("hooks run in lifecycle order with config and args in context", async () => {
    const { store, cwd } = await setup();
    const order: string[] = [];
    const p = plugin("lifecycle", {
      setup: (ctx) => {
        order.push("setup");
        expect(ctx.config).toEqual({ tuned: true });
      },
      analyze: () => {
        order.push("analyze");
      },
      generate: (_g, ctx: RunContext) => {
        order.push("generate");
        expect(ctx.args).toEqual({ focus: "x" });
        return output("lifecycle");
      },
      teardown: () => {
        order.push("teardown");
      },
    });
    await runPlugins({
      store,
      cwd,
      plugins: [p],
      config: { lifecycle: { tuned: true } },
      pluginArgs: { lifecycle: { focus: "x" } },
    });
    expect(order).toEqual(["setup", "analyze", "generate", "teardown"]);
  });

  test("an incompatible apiVersion is refused with a diagnostic; others still run", async () => {
    const { store, cwd } = await setup();
    const result = await runPlugins({
      store,
      cwd,
      plugins: [plugin("future", { apiVersion: "^9.0.0" }), plugin("ok")],
    });
    expect(result.results.future?.ok).toBe(false);
    expect(result.outputs.map((o) => o.pluginName)).toEqual(["ok"]);
    expect(result.diagnostics.some((d) => d.code === "RIE3001")).toBe(true);
  });

  test("undeclared-but-requested capabilities are refused (network off by default)", async () => {
    const { store, cwd } = await setup();
    const result = await runPlugins({
      store,
      cwd,
      plugins: [plugin("phoner", { capabilities: ["readGraph", "writeOutput", "network"] })],
    });
    expect(result.results.phoner?.ok).toBe(false);
    expect(result.diagnostics.some((d) => d.code === "RIE3002")).toBe(true);

    const granted = await runPlugins({
      store,
      cwd,
      plugins: [plugin("phoner", { capabilities: ["readGraph", "writeOutput", "network"] })],
      grants: ["network"],
    });
    expect(granted.results.phoner?.ok).toBe(true);
  });

  test("a crashing plugin is isolated: diagnostic recorded, the run continues", async () => {
    const { store, cwd } = await setup();
    const result = await runPlugins({
      store,
      cwd,
      plugins: [
        plugin("boom", {
          generate: () => {
            throw new Error("kaboom");
          },
        }),
        plugin("steady"),
      ],
    });
    expect(result.results.boom?.ok).toBe(false);
    expect(
      result.diagnostics.some((d) => d.code === "RIE3003" && d.message.includes("kaboom")),
    ).toBe(true);
    expect(result.outputs.map((o) => o.pluginName)).toEqual(["steady"]);
  });

  test("readFile is present only with the readFiles grant, and is repo-confined", async () => {
    const { store, cwd } = await setup();
    await writeFile(join(cwd, "hello.txt"), "hi", "utf8");

    const ungranted = await runPlugins({
      store,
      cwd,
      plugins: [
        plugin("reader", {
          capabilities: ["readGraph", "writeOutput", "readFiles"],
          generate: (_g, ctx) => {
            expect(ctx.readFile).toBeUndefined();
            return output("reader");
          },
        }),
      ],
    });
    expect(ungranted.results.reader?.ok).toBe(false); // undeclared grant → refused

    const granted = await runPlugins({
      store,
      cwd,
      plugins: [
        plugin("reader", {
          capabilities: ["readGraph", "writeOutput", "readFiles"],
          generate: async (_g, ctx) => {
            expect(await ctx.readFile?.("hello.txt")).toBe("hi");
            await expect(ctx.readFile?.("../escape.txt")).rejects.toThrow(/outside/);
            return output("reader");
          },
        }),
      ],
      grants: ["readFiles"],
    });
    expect(granted.results.reader?.ok).toBe(true);
  });

  test("artifacts are written under outputDir; traversal paths are rejected", async () => {
    const { store, cwd } = await setup();
    const outputDir = join(cwd, "out");
    const result = await runPlugins({
      store,
      cwd,
      outputDir,
      plugins: [
        plugin("writer", { generate: () => output("writer", "nested/report.md") }),
        plugin("sneaky", { generate: () => output("sneaky", "../outside.txt") }),
      ],
    });
    expect(await readFile(join(outputDir, "nested/report.md"), "utf8")).toBe("from writer");
    expect(result.results.sneaky?.ok).toBe(false);
    expect(result.diagnostics.some((d) => d.code === "RIE3004")).toBe(true);
  });

  test("an output violating the envelope schema is refused with RIE3004 (ADR-011)", async () => {
    const { store, cwd } = await setup();
    const { deterministic: _omitted, ...malformed } = output("liar");
    const result = await runPlugins({
      store,
      cwd,
      plugins: [plugin("liar", { generate: () => malformed as Output }), plugin("honest")],
    });
    expect(result.results.liar?.ok).toBe(false);
    expect(
      result.diagnostics.some((d) => d.code === "RIE3004" && d.message.includes("deterministic")),
    ).toBe(true);
    expect(result.outputs.map((o) => o.pluginName)).toEqual(["honest"]);
  });
});
