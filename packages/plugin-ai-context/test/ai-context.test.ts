/**
 * ai-context/v1 (docs/07-Plugins/AIContextPlugin.md): deterministic,
 * offline, structure-first context bundles — seed → bounded expansion →
 * rank/prune to token budget → assemble → serialize.
 */

import { runScan } from "@priyanshu-dev0104/rie-core";
import { SqliteGraphStore } from "@priyanshu-dev0104/rie-graph-store-sqlite";
import { defaultLanguages } from "@priyanshu-dev0104/rie-lang-typescript";
import type { PluginRunResult } from "@priyanshu-dev0104/rie-plugin-host";
import { runPlugins } from "@priyanshu-dev0104/rie-plugin-host";
import { loadFixture } from "@priyanshu-dev0104/rie-testkit";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { aiContextPlugin } from "../src/index.js";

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

function bundleOf(result: PluginRunResult): string {
  return String(result.outputs[0]?.artifacts[0]?.content);
}

describe("ai-context plugin", () => {
  test("focus seeds produce a structure-first bundle with signatures, relationships and excerpts", async () => {
    const result = await run({ focus: ["AuthService"] });
    expect(result.results["ai-context"]?.ok).toBe(true);

    const output = result.outputs[0];
    expect(output?.schemaId).toBe("ai-context/v1");
    expect(output?.deterministic).toBe(true);
    expect(output?.artifacts[0]?.path).toBe("context.md");

    const bundle = bundleOf(result);
    expect(bundle).toContain("## Key symbols");
    expect(bundle).toContain("AuthService");
    expect(bundle).toContain("## Relationships");
    // the call edge into hashPassword must be narrated
    expect(bundle).toMatch(/AuthService\.login.*CALLS.*hashPassword/);
    expect(bundle).toContain("## Source excerpts");
    expect(bundle).toContain("class AuthService");
  });

  test("--for intent seeds via full-text search", async () => {
    const result = await run({ for: "hashPassword" });
    const bundle = bundleOf(result);
    expect(bundle).toContain("hashPassword");
    expect(bundle).toContain("## Overview");
  });

  test("bundles are byte-identical across runs (deterministic)", async () => {
    const first = bundleOf(await run({ focus: ["App"], budget: 4000 }));
    const second = bundleOf(await run({ focus: ["App"], budget: 4000 }));
    expect(second).toBe(first);
  });

  test("the token budget is respected and shrinks the bundle", async () => {
    const large = await run({ focus: ["AuthService"], budget: 8000 });
    const small = await run({ focus: ["AuthService"], budget: 500 });

    const largeTokens = large.outputs[0]?.meta?.estTokens as number;
    const smallTokens = small.outputs[0]?.meta?.estTokens as number;
    expect(smallTokens).toBeLessThanOrEqual(500);
    expect(smallTokens).toBeLessThan(largeTokens);
    expect(bundleOf(small).length).toBeLessThan(bundleOf(large).length);
  });

  test("xml and json formats serialize the same structure", async () => {
    const xml = await run({ focus: ["AuthService"], format: "xml" });
    expect(xml.outputs[0]?.artifacts[0]?.path).toBe("context.xml");
    expect(bundleOf(xml)).toMatch(/^<context>/);
    expect(bundleOf(xml)).toContain("<symbol");

    const json = await run({ focus: ["AuthService"], format: "json" });
    expect(json.outputs[0]?.artifacts[0]?.path).toBe("context.json");
    const parsed = JSON.parse(bundleOf(json));
    expect(parsed.schema).toBe("ai-context/v1");
    expect(parsed.symbols.length).toBeGreaterThan(0);
    expect(parsed.relationships.length).toBeGreaterThan(0);
  });

  test("unresolvable seeds fail soft with an honest note", async () => {
    const result = await run({ focus: ["definitelyNotASymbol"] });
    expect(result.results["ai-context"]?.ok).toBe(true);
    expect(bundleOf(result)).toContain("No seeds matched");
  });
});
