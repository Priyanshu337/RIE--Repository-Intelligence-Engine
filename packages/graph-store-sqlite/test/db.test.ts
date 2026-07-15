import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/db.js";

describe("db seam (node:sqlite)", () => {
  it("prepares, runs, and reads back rows with FTS5 available", () => {
    const db = openDatabase(":memory:");
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER)");
    db.exec("CREATE VIRTUAL TABLE t_fts USING fts5(id)");
    const changes = db.transaction(() => {
      db.prepare("INSERT INTO t (id, n) VALUES (?, ?)").run("a", 1);
      db.prepare("INSERT INTO t (id, n) VALUES (?, ?)").run("b", 2);
      return db.prepare("SELECT count(*) AS c FROM t").get() as { c: number };
    });
    expect(changes.c).toBe(2);
    expect((db.prepare("SELECT n FROM t WHERE id = ?").get("b") as { n: number }).n).toBe(2);
    db.close();
  });

  it("rolls back a transaction whose body throws", () => {
    const db = openDatabase(":memory:");
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY)");
    expect(() =>
      db.transaction(() => {
        db.prepare("INSERT INTO t (id) VALUES (?)").run("a");
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect((db.prepare("SELECT count(*) AS c FROM t").get() as { c: number }).c).toBe(0);
    db.close();
  });
});
