/**
 * stats() perf regression (field report I2/I9): degree-based hub ranking on
 * a large graph must be single-pass. The old correlated-subquery form was
 * O(nodes × edges) — 6+ CPU-minutes on a 20K-node production graph.
 */
import { describe, expect, it } from "vitest";
import { SqliteGraphStore } from "../src/index.js";

const NODES = 100_000;
const EDGES = 300_000;

describe("stats() perf regression", () => {
  it(
    `computes stats on ${NODES.toLocaleString("en-US")} nodes / ${EDGES.toLocaleString("en-US")} edges in under 2s`,
    async () => {
      const store = new SqliteGraphStore();
      await store.open({ path: ":memory:" });
      const upsertNodes = Array.from({ length: NODES }, (_, i) => ({
        id: `sym:n${i}`,
        label: "Symbol",
        name: `n${i}`,
      }));
      const upsertEdges = Array.from({ length: EDGES }, (_, i) => ({
        id: `CALLS:e${i}`,
        type: "CALLS",
        src: `sym:n${i % NODES}`,
        dst: `sym:n${(i * 7 + 1) % NODES}`,
      }));
      await store.applyDelta({ upsertNodes, upsertEdges, deleteNodeIds: [], deleteEdgeIds: [], fileScope: [] });

      const t0 = performance.now();
      const stats = store.stats();
      const elapsed = performance.now() - t0;

      expect(stats.totalNodes).toBe(NODES);
      expect(stats.totalEdges).toBe(EDGES);
      expect(stats.topHubs).toHaveLength(5);
      expect(stats.topHubs[0]?.degree).toBeGreaterThan(0);
      expect(elapsed).toBeLessThan(2000);
      await store.close();
    },
    180_000,
  );
});
