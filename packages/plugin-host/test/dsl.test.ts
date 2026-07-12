/**
 * The bounded query DSL behind `rie query` and the MCP `query_graph` tool
 * (docs/08-CLI/Commands.md — "a small, safe query DSL over the GraphQuery
 * primitives; never raw SQL").
 */
import type { Edge, GraphDelta, Node } from "@priyanshu-dev0104/rie-contracts";
import { SqliteGraphStore } from "@priyanshu-dev0104/rie-graph-store-sqlite";
import { afterEach, describe, expect, test } from "vitest";
import { createGraphQuery, executeQuery, parseQuery, resolveNodeRef } from "../src/index.js";

function node(id: string, label: string, extra: Partial<Node> = {}): Node {
  return { id, label, ...extra };
}

function edge(type: string, src: string, dst: string): Edge {
  return { id: `${type}:${src}->:${dst}`, type, src, dst };
}

const GRAPH: GraphDelta = {
  upsertNodes: [
    node("sym:src/auth.ts#AuthService:class", "Symbol", {
      kind: "class",
      name: "AuthService",
      qname: "AuthService",
      lang: "typescript",
    }),
    node("sym:src/auth.ts#AuthService.login:method", "Symbol", {
      kind: "method",
      name: "login",
      qname: "AuthService.login",
      lang: "typescript",
    }),
    node("sym:src/app.ts#run:function", "Symbol", {
      kind: "function",
      name: "run",
      qname: "run",
      lang: "typescript",
    }),
    node("file:src/app.ts", "File", { kind: "source", name: "app.ts", lang: "typescript" }),
    node("file:README.md", "File", { kind: "doc", name: "README.md" }),
    node("mod:src/app.ts", "Module", { name: "src/app.ts" }),
    node("mod:src/auth.ts", "Module", { name: "src/auth.ts" }),
  ],
  upsertEdges: [
    edge("CALLS", "sym:src/app.ts#run:function", "sym:src/auth.ts#AuthService.login:method"),
    edge("IMPORTS", "mod:src/app.ts", "mod:src/auth.ts"),
  ],
  deleteNodeIds: [],
  deleteEdgeIds: [],
  fileScope: [],
};

describe("parseQuery", () => {
  test("parses the supported forms", () => {
    expect(parseQuery("callers of AuthService.login depth 2")).toEqual({
      kind: "callers",
      ref: "AuthService.login",
      depth: 2,
    });
    expect(parseQuery("callees of run")).toEqual({ kind: "callees", ref: "run", depth: 1 });
    expect(parseQuery("importers of src/auth.ts")).toEqual({
      kind: "importers",
      ref: "src/auth.ts",
    });
    expect(parseQuery("dependencies of src/app.ts")).toEqual({
      kind: "dependencies",
      ref: "src/app.ts",
    });
    expect(parseQuery("search login session")).toEqual({ kind: "search", text: "login session" });
    expect(parseQuery("files where kind=source and lang=typescript")).toEqual({
      kind: "find",
      label: "File",
      filters: { kind: "source", lang: "typescript" },
    });
    expect(parseQuery("symbols where kind=class")).toEqual({
      kind: "find",
      label: "Symbol",
      filters: { kind: "class" },
    });
  });

  test("rejects unknown forms with a helpful error", () => {
    expect(() => parseQuery("drop table nodes")).toThrow(/Unsupported query/);
  });
});

describe("executeQuery", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.();
  });

  async function query() {
    const store = new SqliteGraphStore();
    await store.open({ path: ":memory:" });
    await store.applyDelta(GRAPH);
    cleanups.push(() => store.close());
    return createGraphQuery(store);
  }

  test("callers resolves a symbol by qualified name", async () => {
    const q = await query();
    const result = await executeQuery(q, parseQuery("callers of AuthService.login"));
    expect(result.nodes?.map((n) => n.id)).toEqual(["sym:src/app.ts#run:function"]);
  });

  test("plain unique names resolve too; ambiguity would be an error", async () => {
    const q = await query();
    const result = await executeQuery(q, parseQuery("callees of run"));
    expect(result.nodes?.map((n) => n.id)).toEqual(["sym:src/auth.ts#AuthService.login:method"]);
  });

  test("importers/dependencies accept module paths", async () => {
    const q = await query();
    const importers = await executeQuery(q, parseQuery("importers of src/auth.ts"));
    expect(importers.nodes?.map((n) => n.id)).toEqual(["mod:src/app.ts"]);
    const deps = await executeQuery(q, parseQuery("dependencies of src/app.ts"));
    expect(deps.nodes?.map((n) => n.id)).toEqual(["mod:src/auth.ts"]);
  });

  test("find queries filter on label + fields", async () => {
    const q = await query();
    const result = await executeQuery(q, parseQuery("files where kind=source"));
    expect(result.nodes?.map((n) => n.id)).toEqual(["file:src/app.ts"]);
  });

  test("search hits the full-text index", async () => {
    const q = await query();
    const result = await executeQuery(q, parseQuery("search login"));
    expect(result.nodes?.map((n) => n.id)).toContain("sym:src/auth.ts#AuthService.login:method");
  });

  test("unresolvable references fail with candidates, never guess", async () => {
    const q = await query();
    await expect(executeQuery(q, parseQuery("callers of nonexistent"))).rejects.toThrow(
      /No symbol/,
    );
  });
});

describe("resolveNodeRef", () => {
  const DUP_SYMBOLS: GraphDelta = {
    upsertNodes: [
      node("sym:src/a.ts#Util.helper:method", "Symbol", {
        kind: "method",
        name: "helper",
        qname: "Util.helper",
      }),
      node("sym:src/b.ts#Tools.helper:method", "Symbol", {
        kind: "method",
        name: "helper",
        qname: "Tools.helper",
      }),
    ],
    upsertEdges: [],
    deleteNodeIds: [],
    deleteEdgeIds: [],
    fileScope: [],
  };

  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.();
  });

  async function query() {
    const store = new SqliteGraphStore();
    await store.open({ path: ":memory:" });
    await store.applyDelta(GRAPH);
    await store.applyDelta(DUP_SYMBOLS);
    cleanups.push(() => store.close());
    return createGraphQuery(store);
  }

  test("resolves exact id, then symbol qname, then bare name, then module path", async () => {
    const q = await query();
    expect((await resolveNodeRef(q, "file:README.md")).id).toBe("file:README.md");
    expect((await resolveNodeRef(q, "AuthService.login")).id).toBe(
      "sym:src/auth.ts#AuthService.login:method",
    );
    expect((await resolveNodeRef(q, "login")).id).toBe("sym:src/auth.ts#AuthService.login:method");
    expect((await resolveNodeRef(q, "src/app.ts")).id).toBe("mod:src/app.ts");
  });

  test("ambiguous bare names fail listing every candidate", async () => {
    const q = await query();
    const error = await resolveNodeRef(q, "helper").catch((e: unknown) => e as Error);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("Util.helper");
    expect((error as Error).message).toContain("Tools.helper");
  });

  test("unknown references fail naming the strategies tried", async () => {
    const q = await query();
    await expect(resolveNodeRef(q, "nope")).rejects.toThrow(/No node matches "nope"/);
  });
});
