/**
 * Graph assertions for tests (docs/09-Implementation/TestingStrategy.md).
 * Framework-agnostic: each helper throws on mismatch, which any test
 * runner (vitest included) reports as a failing test.
 */
import type { Edge, Node } from "@priyanshu-dev0104/rie-contracts";

export function expectNode(nodes: readonly Node[], id: string, expected: Partial<Node> = {}): Node {
  const node = nodes.find((n) => n.id === id);
  if (!node) {
    throw new Error(`expectNode: no node with id "${id}" in graph (${nodes.length} nodes)`);
  }
  for (const [key, value] of Object.entries(expected)) {
    const actual = (node as unknown as Record<string, unknown>)[key];
    if (actual !== value) {
      throw new Error(
        `expectNode: node "${id}" field "${key}" expected ${JSON.stringify(value)}, got ${JSON.stringify(actual)}`,
      );
    }
  }
  return node;
}

export function expectEdge(
  edges: readonly Edge[],
  src: string,
  dst: string,
  type: string,
  expectedProps: Record<string, unknown> = {},
): Edge {
  const edge = edges.find((e) => e.src === src && e.dst === dst && e.type === type);
  if (!edge) {
    throw new Error(
      `expectEdge: no ${type} edge ${src} -> ${dst} in graph (${edges.length} edges)`,
    );
  }
  for (const [key, value] of Object.entries(expectedProps)) {
    const actual = edge.props?.[key];
    if (actual !== value) {
      throw new Error(
        `expectEdge: edge ${type} ${src}->${dst} prop "${key}" expected ${JSON.stringify(value)}, got ${JSON.stringify(actual)}`,
      );
    }
  }
  return edge;
}

export interface ExpectSymbolOpts {
  kind?: string;
  visibility?: string;
  exported?: boolean;
}

export function expectSymbol(
  nodes: readonly Node[],
  id: string,
  opts: ExpectSymbolOpts = {},
): Node {
  const node = expectNode(nodes, id, { label: "Symbol" });
  if (opts.kind !== undefined && node.kind !== opts.kind) {
    throw new Error(`expectSymbol: "${id}" expected kind "${opts.kind}", got "${node.kind}"`);
  }
  if (opts.visibility !== undefined && node.props?.visibility !== opts.visibility) {
    throw new Error(
      `expectSymbol: "${id}" expected visibility "${opts.visibility}", got "${node.props?.visibility}"`,
    );
  }
  if (opts.exported !== undefined && node.props?.exported !== opts.exported) {
    throw new Error(`expectSymbol: "${id}" expected exported=${opts.exported}`);
  }
  return node;
}
