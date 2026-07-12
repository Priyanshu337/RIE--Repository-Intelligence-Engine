/**
 * Property tests (docs/09-Implementation/TestingStrategy.md, Milestones M1):
 * determinism (run-to-run), parallel == serial, and run-to-run ordering.
 * Asserted on both the trivial fixture and the real ts-small pipeline.
 */
import { defaultLanguages } from "@priyanshu-dev0104/rie-lang-typescript";
import { loadFixture } from "@priyanshu-dev0104/rie-testkit";
import { describe, expect, test } from "vitest";
import { runScan } from "../src/index.js";

describe("determinism", () => {
  test("two cold scans of the same fixture produce identical graph hashes", async () => {
    const fixtureA = await loadFixture("empty");
    const fixtureB = await loadFixture("empty");
    try {
      const a = await runScan({ path: fixtureA.root });
      const b = await runScan({ path: fixtureB.root });
      expect(a.report.graph.hash).toBe(b.report.graph.hash);
    } finally {
      await fixtureA.cleanup();
      await fixtureB.cleanup();
    }
  });

  test("two cold scans of ts-small (separate copies) produce identical graphs", async () => {
    const fixtureA = await loadFixture("ts-small");
    const fixtureB = await loadFixture("ts-small");
    try {
      const a = await runScan({ path: fixtureA.root, languages: defaultLanguages });
      const b = await runScan({ path: fixtureB.root, languages: defaultLanguages });
      expect(a.report.graph.hash).toBe(b.report.graph.hash);
      // run-to-run ordering: the serialized node/edge sequence is identical, not just the hash
      expect(a.graph.nodes.map((n) => n.id)).toEqual(b.graph.nodes.map((n) => n.id));
      expect(a.graph.edges.map((e) => e.id)).toEqual(b.graph.edges.map((e) => e.id));
    } finally {
      await fixtureA.cleanup();
      await fixtureB.cleanup();
    }
  });

  test("parallel == serial: concurrency never changes the graph", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      const serial = await runScan({
        path: fixture.root,
        languages: defaultLanguages,
        concurrency: 1,
      });
      const parallel = await runScan({
        path: fixture.root,
        languages: defaultLanguages,
        concurrency: 8,
      });
      expect(serial.report.graph.hash).toBe(parallel.report.graph.hash);
      expect(serial.graph.nodes.map((n) => n.id)).toEqual(parallel.graph.nodes.map((n) => n.id));
    } finally {
      await fixture.cleanup();
    }
  });
});
