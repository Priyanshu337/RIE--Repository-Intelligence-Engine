/**
 * rie report --html (field report I10): a self-contained offline page —
 * inline CSS, zero external requests — with counts, hubs, communities.
 */
import { runScan } from "@ri-engine/rie-core";
import { SqliteGraphStore } from "@ri-engine/rie-graph-store-sqlite";
import { defaultLanguages } from "@ri-engine/rie-lang-typescript";
import { runPlugins } from "@ri-engine/rie-plugin-host";
import { loadFixture } from "@ri-engine/rie-testkit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { reportPlugin } from "../src/index.js";

let store: SqliteGraphStore;
let root: string;
let cleanupFixture: () => Promise<void>;

beforeAll(async () => {
  const fixture = await loadFixture("ts-small");
  root = fixture.root;
  cleanupFixture = fixture.cleanup;
  store = new SqliteGraphStore();
  await store.open({ path: ":memory:" });
  await runScan({ path: root, languages: defaultLanguages, store });
});

afterAll(async () => {
  await store.close();
  await cleanupFixture();
});

describe("report --html", () => {
  it("emits a self-contained report.html artifact alongside report.md", async () => {
    const result = await runPlugins({
      store,
      cwd: root,
      plugins: [reportPlugin],
      pluginArgs: { report: { html: true } },
    });
    expect(result.results.report?.ok).toBe(true);
    const paths = result.outputs[0]?.artifacts.map((a) => a.path);
    expect(paths).toEqual(["report.md", "report.html"]);

    const html = String(result.outputs[0]?.artifacts[1]?.content);
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("Top hubs");
    expect(html).toContain("AuthService"); // fixture hub appears
    expect(html).not.toMatch(/src=["']https?:/); // no external requests
    expect(html).not.toMatch(/href=["']https?:/);
    expect(html).not.toMatch(/@import/);
  });

  it("html output is deterministic", async () => {
    const run = async () =>
      String(
        (
          await runPlugins({
            store,
            cwd: root,
            plugins: [reportPlugin],
            pluginArgs: { report: { html: true } },
          })
        ).outputs[0]?.artifacts[1]?.content,
      );
    expect(await run()).toBe(await run());
  });

  it("without the flag only report.md is emitted (backwards compatible)", async () => {
    const result = await runPlugins({ store, cwd: root, plugins: [reportPlugin] });
    expect(result.outputs[0]?.artifacts.map((a) => a.path)).toEqual(["report.md"]);
  });

  it("escapes HTML-hostile symbol names", async () => {
    const hostile = new SqliteGraphStore();
    await hostile.open({ path: ":memory:" });
    await hostile.applyDelta({
      upsertNodes: [
        { id: "sym:a", label: "Symbol", name: "<script>alert(1)</script>", qname: "<script>alert(1)</script>", kind: "function" },
        { id: "sym:b", label: "Symbol", name: "b", qname: "b", kind: "function" },
      ],
      upsertEdges: [{ id: "CALLS:sym:a->:sym:b", type: "CALLS", src: "sym:a", dst: "sym:b" }],
      deleteNodeIds: [],
      deleteEdgeIds: [],
      fileScope: [],
    });
    const result = await runPlugins({
      store: hostile,
      cwd: root,
      plugins: [reportPlugin],
      pluginArgs: { report: { html: true } },
    });
    const html = String(result.outputs[0]?.artifacts[1]?.content);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
    await hostile.close();
  });
});
