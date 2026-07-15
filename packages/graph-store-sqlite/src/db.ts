/**
 * Single seam over the SQLite driver (ADR-007). node:sqlite is built into
 * Node >=22.13, so the store carries zero native dependencies and can never
 * hit a NODE_MODULE_VERSION mismatch (field report 2026-07-14, Issue #1).
 * Nothing outside this file may import the driver directly.
 */
import type { StatementSync } from "node:sqlite";

// Loaded at call time, not import time: a static `import "node:sqlite"` emits
// its pre-Node-24 ExperimentalWarning during ESM linking, before any consumer
// code (e.g. the CLI's warning filter) has a chance to run.
function sqlite(): typeof import("node:sqlite") {
  return process.getBuiltinModule("node:sqlite");
}

export interface DbStatement {
  all(...args: unknown[]): unknown[];
  get(...args: unknown[]): unknown;
  run(...args: unknown[]): { changes: number };
}

export interface Db {
  prepare(sql: string): DbStatement;
  exec(sql: string): void;
  transaction<T>(fn: () => T): T;
  close(): void;
}

export function openDatabase(path: string, opts: { readonly?: boolean } = {}): Db {
  const db = new (sqlite().DatabaseSync)(path, { readOnly: opts.readonly ?? false });
  // args pass through untyped: callers bind positionals or one named-param
  // object (bare keys for @named SQL params — allowed by node:sqlite default)
  const wrap = (stmt: StatementSync): DbStatement => ({
    all: (...args) => stmt.all(...(args as never[])) as unknown[],
    get: (...args) => stmt.get(...(args as never[])),
    run: (...args) => {
      const result = stmt.run(...(args as never[]));
      return { changes: Number(result.changes) };
    },
  });
  return {
    prepare: (sql) => wrap(db.prepare(sql)),
    exec: (sql) => db.exec(sql),
    transaction: <T>(fn: () => T): T => {
      db.exec("BEGIN");
      try {
        const out = fn();
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
    close: () => db.close(),
  };
}
