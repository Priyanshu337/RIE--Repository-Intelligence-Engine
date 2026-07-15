/**
 * `rie doctor [--fix]` — environment and graph health checks (field report
 * 2026-07-14, P0-2). Every failure mode the report hit as a raw stack trace
 * gets a named check with a plain-language detail line. --fix only ever
 * removes a stale lock and runs PRAGMA optimize; it is never destructive.
 */
import { existsSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { EXIT_CODES, GRAPH_SCHEMA_VERSION } from "@ri-engine/rie-contracts";
import { openDatabase } from "@ri-engine/rie-graph-store-sqlite";

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
}

const MIN_NODE = { major: 22, minor: 13 };
const STABLE_SQLITE_MAJOR = 24;

function checkNodeVersion(): DoctorCheck {
  const current = process.versions.node;
  const [major = 0, minor = 0] = current.split(".").map(Number);
  const ok = major > MIN_NODE.major || (major === MIN_NODE.major && minor >= MIN_NODE.minor);
  const stableNote =
    ok && major < STABLE_SQLITE_MAJOR
      ? ` (node:sqlite is experimental below ${STABLE_SQLITE_MAJOR}; Node ${STABLE_SQLITE_MAJOR}+ recommended)`
      : "";
  return {
    name: "node-version",
    ok,
    detail: ok
      ? `Node ${current}${stableNote}`
      : `Node ${current} — rie requires >=${MIN_NODE.major}.${MIN_NODE.minor}`,
  };
}

function checkSqliteFts5(): DoctorCheck {
  try {
    const db = openDatabase(":memory:");
    db.exec("CREATE VIRTUAL TABLE t USING fts5(x)");
    db.close();
    return { name: "sqlite-fts5", ok: true, detail: "node:sqlite loads, FTS5 available" };
  } catch (error) {
    return {
      name: "sqlite-fts5",
      ok: false,
      detail: `node:sqlite failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

function checkGraphIntegrity(dbPath: string): DoctorCheck {
  if (!existsSync(dbPath)) {
    return { name: "graph-integrity", ok: true, detail: "no graph yet (run `rie scan`)" };
  }
  try {
    const db = openDatabase(dbPath, { readonly: true });
    const row = db.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
    db.close();
    const ok = row.integrity_check === "ok";
    return {
      name: "graph-integrity",
      ok,
      detail: ok ? "PRAGMA integrity_check: ok" : `integrity_check: ${row.integrity_check}`,
    };
  } catch (error) {
    return {
      name: "graph-integrity",
      ok: false,
      detail: `cannot open graph: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

function checkSchemaVersion(dbPath: string): DoctorCheck {
  if (!existsSync(dbPath)) {
    return { name: "schema-version", ok: true, detail: "no graph yet" };
  }
  try {
    const db = openDatabase(dbPath, { readonly: true });
    const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as
      | { value: string }
      | undefined;
    db.close();
    if (row === undefined) {
      return { name: "schema-version", ok: false, detail: "graph has no schema_version stamp" };
    }
    const ok = row.value === GRAPH_SCHEMA_VERSION;
    return {
      name: "schema-version",
      ok,
      detail: ok
        ? `graph schema ${row.value}`
        : `graph schema ${row.value} != engine ${GRAPH_SCHEMA_VERSION} — next scan rebuilds`,
    };
  } catch (error) {
    return {
      name: "schema-version",
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function checkStaleLock(rieDir: string, fix: boolean): Promise<DoctorCheck> {
  const lockPath = join(rieDir, "lock");
  if (!existsSync(lockPath)) {
    return { name: "stale-lock", ok: true, detail: "no lock present" };
  }
  let pid: number | undefined;
  let command = "unknown";
  try {
    const parsed = JSON.parse(await readFile(lockPath, "utf8")) as {
      pid?: number;
      command?: string;
    };
    pid = parsed.pid;
    command = parsed.command ?? "unknown";
  } catch {
    // unreadable lock counts as stale
  }
  if (pid !== undefined && pidAlive(pid)) {
    return {
      name: "stale-lock",
      ok: true,
      detail: `lock held by live process (pid ${pid}, ${command})`,
    };
  }
  if (fix) {
    rmSync(lockPath, { force: true });
    return { name: "stale-lock", ok: true, detail: "stale lock removed (--fix)" };
  }
  return {
    name: "stale-lock",
    ok: false,
    detail: `stale lock at ${lockPath} (pid ${pid ?? "?"} not running) — rerun with --fix`,
  };
}

export async function collectDoctorChecks(
  rootDir: string,
  opts: { fix?: boolean } = {},
): Promise<DoctorCheck[]> {
  const rieDir = join(rootDir, ".rie");
  const dbPath = join(rieDir, "graph.db");
  const checks: DoctorCheck[] = [
    checkNodeVersion(),
    checkSqliteFts5(),
    checkGraphIntegrity(dbPath),
    checkSchemaVersion(dbPath),
    await checkStaleLock(rieDir, opts.fix ?? false),
  ];
  if (opts.fix === true && existsSync(dbPath)) {
    try {
      const db = openDatabase(dbPath);
      db.exec("PRAGMA optimize");
      db.close();
    } catch {
      // optimize is best-effort; integrity check above already reported real problems
    }
  }
  return checks;
}

export async function runDoctorCommand(argv: string[]): Promise<number> {
  const fix = argv.includes("--fix");
  const positional = argv.filter((a) => !a.startsWith("-"));
  const rootDir = resolve(positional[0] ?? ".");
  const checks = await collectDoctorChecks(rootDir, { fix });
  for (const check of checks) {
    process.stdout.write(`  ${check.ok ? "✓" : "✗"} ${check.name} — ${check.detail}\n`);
  }
  const failed = checks.filter((c) => !c.ok);
  if (failed.length > 0) {
    process.stdout.write(`\n${failed.length} check(s) failed.\n`);
    return EXIT_CODES.runtimeFailure;
  }
  process.stdout.write("\nAll checks passed.\n");
  return EXIT_CODES.success;
}
