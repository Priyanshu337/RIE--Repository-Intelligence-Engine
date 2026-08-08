/**
 * NL seed fallback (field report I16, head-to-head 2026-07-14): a
 * conversational --for question must not come back empty when per-term
 * search can find seeds. RIE3101 stays for genuinely unanswerable intents.
 */
import { runScan } from "@ri-engine/rie-core";
import { SqliteGraphStore } from "@ri-engine/rie-graph-store-sqlite";
import { defaultLanguages } from "@ri-engine/rie-lang-typescript";
import type { PluginRunResult } from "@ri-engine/rie-plugin-host";
import { runPlugins } from "@ri-engine/rie-plugin-host";
import { loadFixture } from "@ri-engine/rie-testkit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractQueryTerms } from "../src/ai-context.js";
import { aiContextPlugin } from "../src/index.js";

describe("extractQueryTerms", () => {
  it("extracts meaningful singular terms from the benchmark question", () => {
    expect(extractQueryTerms("how are campaign messages sent to contacts")).toEqual([
      "campaign",
      "message",
      "sent",
      "contact",
    ]);
  });

  it("drops stopwords and short tokens", () => {
    expect(extractQueryTerms("What is the DB?")).toEqual([]);
  });

  it("dedupes while preserving question order", () => {
    expect(extractQueryTerms("users and user sessions for users")).toEqual(["user", "session"]);
  });
});

describe("NL seed fallback (integration)", () => {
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

  async function run(args: Record<string, unknown>): Promise<PluginRunResult> {
    return runPlugins({
      store,
      cwd: root,
      plugins: [aiContextPlugin],
      grants: ["readFiles"],
      pluginArgs: { "ai-context": args },
    });
  }

  it("seeds a conversational question via per-term fallback (RIE3102, not RIE3101)", async () => {
    const result = await run({ for: "how does the auth service log users in" });
    expect(result.results["ai-context"]?.ok).toBe(true);
    const bundle = String(result.outputs[0]?.artifacts[0]?.content);
    expect(bundle).toContain("AuthService");
    expect(result.diagnostics.some((d) => d.code === "RIE3102")).toBe(true);
    expect(result.diagnostics.some((d) => d.code === "RIE3101")).toBe(false);
  });

  it("still reports RIE3101 when even the fallback finds nothing", async () => {
    const result = await run({ for: "quantum blockchain telepathy" });
    expect(result.diagnostics.some((d) => d.code === "RIE3101")).toBe(true);
    expect(result.diagnostics.some((d) => d.code === "RIE3102")).toBe(false);
  });

  it("still term-seeds when a misspelled --focus would otherwise suppress fallback", async () => {
    const result = await run({
      for: "how does the auth service log users in",
      focus: ["this-focus-does-not-exist-xyz"],
    });
    expect(result.results["ai-context"]?.ok).toBe(true);
    expect(result.diagnostics.some((d) => d.code === "RIE3102")).toBe(true);
    expect(result.diagnostics.some((d) => d.code === "RIE3101")).toBe(false);
  });
});
