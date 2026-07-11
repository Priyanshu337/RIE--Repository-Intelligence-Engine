/**
 * computeGraphHash is a versioned determinism contract: any internal
 * optimization must produce byte-identical hashes to the naive reference
 * formula — sha256(JSON.stringify({nodes: sortedById, edges: sortedById})).
 */
import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import type { Edge, Node } from "../src/index.js";
import { computeGraphHash } from "../src/index.js";

function referenceHash(nodes: readonly Node[], edges: readonly Edge[]): string {
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const canonical = JSON.stringify({
    nodes: [...nodes].sort(byId),
    edges: [...edges].sort(byId),
  });
  return createHash("sha256").update(canonical).digest("hex");
}

function sampleNode(i: number): Node {
  return {
    id: `sym:src/m${i}.ts#fn${i}:function`,
    label: "Symbol",
    kind: "function",
    name: `fn${i}`,
    file_id: `file:src/m${i}.ts`,
    props: { exported: i % 2 === 0, span: { startLine: i, startCol: 1, endLine: i, endCol: 9 } },
  };
}

function sampleEdge(i: number): Edge {
  return {
    id: `DECLARES:mod:src/m${i}.ts->:sym:src/m${i}.ts#fn${i}:function`,
    type: "DECLARES",
    src: `mod:src/m${i}.ts`,
    dst: `sym:src/m${i}.ts#fn${i}:function`,
    props: { resolved: true },
  };
}

describe("computeGraphHash", () => {
  test("matches the reference formula on sorted input", () => {
    const nodes = Array.from({ length: 50 }, (_, i) => sampleNode(i)).sort((a, b) =>
      a.id < b.id ? -1 : 1,
    );
    const edges = Array.from({ length: 80 }, (_, i) => sampleEdge(i)).sort((a, b) =>
      a.id < b.id ? -1 : 1,
    );
    expect(computeGraphHash(nodes, edges)).toBe(referenceHash(nodes, edges));
  });

  test("matches the reference formula on unsorted input (order independence)", () => {
    const nodes = Array.from({ length: 50 }, (_, i) => sampleNode(i)).reverse();
    const edges = Array.from({ length: 80 }, (_, i) => sampleEdge(i));
    // deliberately shuffled deterministically
    edges.sort((a, b) => (a.id.length % 2) - (b.id.length % 2) || (a.id > b.id ? -1 : 1));
    expect(computeGraphHash(nodes, edges)).toBe(referenceHash(nodes, edges));
    expect(computeGraphHash([...nodes].reverse(), [...edges].reverse())).toBe(
      referenceHash(nodes, edges),
    );
  });

  test("empty graph matches the reference", () => {
    expect(computeGraphHash([], [])).toBe(referenceHash([], []));
  });
});
