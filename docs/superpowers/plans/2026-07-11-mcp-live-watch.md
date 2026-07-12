# MCP Live Watch + `.rieignore` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `rie serve --mcp` keeps the knowledge graph continuously fresh by watching the repo and running debounced incremental rescans, and a root `.rieignore` file excludes paths from both scans and the watcher.

**Architecture:** A new `loadRieignore` helper in `@priyanshu-dev0104/rie-core` is merged into the effective exclude set inside `runScan` (so every scan path honors it and the facts-cache key invalidates correctly). A new watcher module in `apps/cli` wraps Node's built-in `fs.watch(root, { recursive: true })` with an event filter (reusing discovery's exact exclusion predicate, exported from core) and a debounce-coalescing scheduler that serializes rescans against the already-open `SqliteGraphStore` shared with the MCP request loop. `serve.ts` wires it in, on by default.

**Tech Stack:** Node 20+ built-ins only (`fs.watch`, no chokidar — it is the *documented fallback*, not installed), TypeScript strict, vitest, better-sqlite3 (existing).

**Spec:** `docs/superpowers/specs/2026-07-11-mcp-live-watch-design.md` — read it before starting.

## Global Constraints

- Node `>=20` (root `package.json` engines); ESM (`"type": "module"`); imports of local files use `.js` extensions.
- **Zero new dependencies.** Watch library is built-in `fs.watch`; chokidar is deliberately NOT added.
- `@priyanshu-dev0104/rie-core` stays pure of CLI concerns; the composition root is `apps/cli` (ProjectStructure.md). Core never imports from apps.
- Fail-open everywhere: a watch/rescan error must never crash the MCP server or block a query (mirrors `rie hook`'s contract).
- Determinism: nothing here may feed wall-clock or event ordering into graph content.
- Diagnostics use the existing shape `{ code, severity, message, file?, hint? }` from `@priyanshu-dev0104/rie-contracts`. New code for bad `.rieignore` lines: `RIE1003` (verify unused first: `grep -rn "RIE1003" packages apps docs` → expect no code-assigning hits).
- Conventional Commits; run tests via `pnpm --filter <pkg> test`; CLI tests execute the **built** CLI, so `pnpm build` before running `@priyanshu-dev0104/rie-cli` tests.
- Lint/format is Biome: `pnpm lint` must pass; 2-space indent, double quotes.

---

### Task 1: `.rieignore` parser + loader in `@priyanshu-dev0104/rie-core`

**Files:**
- Create: `packages/core/src/pipeline/rieignore.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/rieignore.test.ts`

**Interfaces:**
- Consumes: `Diagnostic` type from `@priyanshu-dev0104/rie-contracts`.
- Produces: `parseRieignore(content: string): RieignoreResult` and `loadRieignore(root: string): Promise<RieignoreResult>` where `RieignoreResult = { patterns: string[]; diagnostics: Diagnostic[] }`. Patterns come out normalized to the three `matchesExclude` forms (`dir/**`, `**/*.ext`, exact path). Task 2 calls `loadRieignore` inside `runScan`; Task 5 calls it from `fresh.ts`. Both import from `@priyanshu-dev0104/rie-core` (re-exported via `packages/core/src/index.ts`).

- [ ] **Step 1: Verify RIE1003 is unassigned**

Run: `grep -rn "RIE1003" packages apps docs`
Expected: no hits that assign the code to another meaning (doc tables listing ranges are fine).

- [ ] **Step 2: Write the failing tests**

Create `packages/core/test/rieignore.test.ts`:

```ts
/**
 * .rieignore v1 (docs/06-Pipeline/RepositoryDiscovery.md): parse-level
 * normalization into the three matchesExclude forms; unsupported lines
 * warn (RIE1003) and are skipped; missing file is not an error.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { loadRieignore, parseRieignore } from "../src/index.js";

describe("parseRieignore", () => {
  test("skips blank lines and comments", () => {
    const result = parseRieignore("\n# a comment\n\n  \n");
    expect(result.patterns).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });

  test("normalizes 'dir/' to a subtree glob", () => {
    expect(parseRieignore("vendor/\n").patterns).toEqual(["vendor/**"]);
  });

  test("keeps 'dir/**' as-is", () => {
    expect(parseRieignore("generated/out/**\n").patterns).toEqual(["generated/out/**"]);
  });

  test("normalizes '*.ext' to an extension glob", () => {
    expect(parseRieignore("*.gen.ts\n").patterns).toEqual(["**/*.gen.ts"]);
  });

  test("keeps '**/*.ext' as-is", () => {
    expect(parseRieignore("**/*.min.js\n").patterns).toEqual(["**/*.min.js"]);
  });

  test("keeps an exact repo-relative path", () => {
    expect(parseRieignore("src/legacy/big.ts\n").patterns).toEqual(["src/legacy/big.ts"]);
  });

  test("warns RIE1003 on negation, mid-path wildcards, and starred dirs — and skips them", () => {
    const result = parseRieignore("!keep.ts\nsrc/*.ts\nsrc/*/\nvendor/\n");
    expect(result.patterns).toEqual(["vendor/**"]);
    expect(result.diagnostics).toHaveLength(3);
    for (const diagnostic of result.diagnostics) {
      expect(diagnostic.code).toBe("RIE1003");
      expect(diagnostic.severity).toBe("warning");
      expect(diagnostic.file).toBe(".rieignore");
    }
    // line numbers point at the offending lines
    expect(result.diagnostics[0]?.message).toContain(".rieignore:1");
    expect(result.diagnostics[1]?.message).toContain(".rieignore:2");
    expect(result.diagnostics[2]?.message).toContain(".rieignore:3");
  });
});

describe("loadRieignore", () => {
  test("missing file yields empty result, no diagnostics", async () => {
    const root = await mkdtemp(join(tmpdir(), "rie-rieignore-"));
    try {
      const result = await loadRieignore(root);
      expect(result.patterns).toEqual([]);
      expect(result.diagnostics).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("reads and parses <root>/.rieignore", async () => {
    const root = await mkdtemp(join(tmpdir(), "rie-rieignore-"));
    try {
      await writeFile(join(root, ".rieignore"), "# gen output\n*.gen.ts\nvendor/\n", "utf8");
      const result = await loadRieignore(root);
      expect(result.patterns).toEqual(["**/*.gen.ts", "vendor/**"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `pnpm --filter @priyanshu-dev0104/rie-core test -- rieignore`
Expected: FAIL — `parseRieignore` / `loadRieignore` are not exported.

- [ ] **Step 4: Implement the module**

Create `packages/core/src/pipeline/rieignore.ts`:

```ts
/**
 * `.rieignore` (docs/06-Pipeline/RepositoryDiscovery.md): a root-level
 * ignore file consumed by every scan path. v1 supports exactly the three
 * matchesExclude pattern forms — subtree (`dir/` or `dir/**`), extension
 * (`*.ext` or `**/*.ext`), exact repo-relative path. Anything else warns
 * (RIE1003) and is skipped; full gitignore semantics (negation, mid-path
 * wildcards) are a documented hardening item.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Diagnostic } from "@priyanshu-dev0104/rie-contracts";

export interface RieignoreResult {
  /** normalized into matchesExclude's three forms */
  patterns: string[];
  diagnostics: Diagnostic[];
}

export function parseRieignore(content: string): RieignoreResult {
  const patterns: string[] = [];
  const diagnostics: Diagnostic[] = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] as string).trim();
    if (line === "" || line.startsWith("#")) continue;
    if (line.endsWith("/") && !line.includes("*") && !line.startsWith("!")) {
      patterns.push(`${line.slice(0, -1)}/**`);
    } else if (line.endsWith("/**") && !line.startsWith("!") && !line.slice(0, -3).includes("*")) {
      patterns.push(line);
    } else if (line.startsWith("**/*.") && !line.slice(5).includes("*")) {
      patterns.push(line);
    } else if (line.startsWith("*.") && !line.slice(2).includes("*")) {
      patterns.push(`**/${line}`);
    } else if (!line.includes("*") && !line.startsWith("!")) {
      patterns.push(line); // exact repo-relative path
    } else {
      diagnostics.push({
        code: "RIE1003",
        severity: "warning",
        message: `.rieignore:${i + 1}: unsupported pattern "${line}" — v1 supports dir/, *.ext, and exact paths`,
        file: ".rieignore",
        hint: "Full gitignore semantics (negation, mid-path wildcards) are not yet implemented; see docs/06-Pipeline/RepositoryDiscovery.md.",
      });
    }
  }
  return { patterns, diagnostics };
}

/** Missing file is the common case and not an error. */
export async function loadRieignore(root: string): Promise<RieignoreResult> {
  let content: string;
  try {
    content = await readFile(join(root, ".rieignore"), "utf8");
  } catch {
    return { patterns: [], diagnostics: [] };
  }
  return parseRieignore(content);
}
```

Modify `packages/core/src/index.ts` — the whole file becomes:

```ts
export * from "./orchestrator/scan.js";
export * from "./pipeline/rieignore.js";
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm --filter @priyanshu-dev0104/rie-core test -- rieignore`
Expected: PASS (all tests in the two describes).

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/pipeline/rieignore.ts packages/core/src/index.ts packages/core/test/rieignore.test.ts
git commit -m "feat(core): .rieignore v1 parser + loader (RIE1003 for unsupported lines)"
```

---

### Task 2: Wire `.rieignore` into `runScan` + export the shared exclusion predicate

**Files:**
- Modify: `packages/core/src/orchestrator/scan.ts` (runScan body, ~lines 131–185)
- Modify: `packages/core/src/pipeline/discovery.ts` (export constants + new predicate)
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/rieignore.test.ts` (append) and `packages/core/test/discovery-predicate.test.ts` (new)

**Interfaces:**
- Consumes: `loadRieignore` from Task 1; existing `discoverFiles`, `matchesExclude`, `EXCLUDED_DIRS`, `EXCLUDED_FILES` in `discovery.ts`; `runScan` options (`exclude` is analysis-affecting and already in the facts-cache `versionKey`).
- Produces: (a) `runScan` transparently honors `<root>/.rieignore` — patterns merge into the effective exclude used for BOTH discovery and the cache `versionKey`; (b) `isExcludedPath(rel: string, exclude?: readonly string[]): boolean` exported from `@priyanshu-dev0104/rie-core` — the single predicate Task 4's watcher uses. `EXCLUDED_DIRS: ReadonlySet<string>` and `EXCLUDED_FILES: ReadonlySet<string>` become exported.

- [ ] **Step 1: Write the failing predicate tests**

Create `packages/core/test/discovery-predicate.test.ts`:

```ts
/**
 * Filter parity (spec test 6): the watcher's event predicate and discovery
 * must agree. isExcludedPath is that single shared predicate; this table
 * pins its behavior against discovery's constants and matchesExclude.
 */
import { describe, expect, test } from "vitest";
import { isExcludedPath } from "../src/index.js";

describe("isExcludedPath", () => {
  const exclude = ["vendor/**", "**/*.gen.ts", "src/legacy/big.ts"];

  test.each([
    // [rel path, expected excluded?]
    ["src/app.ts", false],
    ["node_modules/x/index.js", true], // EXCLUDED_DIRS segment
    [".rie/graph.db", true], // .rie always ignored — prevents the rescan feedback loop
    [".git/HEAD", true],
    ["dist/out.js", true],
    ["coverage/lcov.info", true],
    ["a/b/node_modules/c.js", true], // nested excluded segment
    [".DS_Store", true], // EXCLUDED_FILES
    ["src/.DS_Store", true],
    ["vendor/lib.js", true], // exclude pattern: subtree
    ["vendor", true], // subtree root itself
    ["src/x.gen.ts", true], // exclude pattern: extension
    ["src/legacy/big.ts", true], // exclude pattern: exact
    ["src/legacy/small.ts", false],
    [".rieignore", false], // the ignore file itself is never ignored
  ])("%s → excluded=%s", (rel, expected) => {
    expect(isExcludedPath(rel, exclude)).toBe(expected);
  });

  test("no patterns: only built-in dir/file excludes apply", () => {
    expect(isExcludedPath("vendor/lib.js")).toBe(false);
    expect(isExcludedPath("node_modules/x.js")).toBe(true);
  });
});
```

- [ ] **Step 2: Write the failing runScan tests**

Append to `packages/core/test/rieignore.test.ts` (add imports at top of file: `import { mkdir } from "node:fs/promises";` merged into the existing `node:fs/promises` import, plus the two below):

```ts
import { defaultLanguages } from "@priyanshu-dev0104/rie-lang-typescript";
import { runScan } from "../src/index.js";
```

```ts
describe("runScan honors .rieignore", () => {
  async function makeRepo(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "rie-rieignore-scan-"));
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "a.ts"), "export function keep(): number {\n  return 1;\n}\n", "utf8");
    await writeFile(join(root, "src", "b.gen.ts"), "export function drop(): number {\n  return 2;\n}\n", "utf8");
    return root;
  }

  test("cold scan: ignored files never enter the graph", async () => {
    const root = await makeRepo();
    try {
      await writeFile(join(root, ".rieignore"), "*.gen.ts\n", "utf8");
      const { graph } = await runScan({ path: root, languages: defaultLanguages });
      const ids = graph.nodes.map((n) => n.id);
      expect(ids).toContain("file:src/a.ts");
      expect(ids).not.toContain("file:src/b.gen.ts");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("incremental scan: adding a pattern removes the file's nodes", async () => {
    const root = await makeRepo();
    const cacheDir = join(root, ".rie", "cache");
    try {
      const first = await runScan({ path: root, languages: defaultLanguages, cacheDir });
      expect(first.graph.nodes.map((n) => n.id)).toContain("file:src/b.gen.ts");

      await writeFile(join(root, ".rieignore"), "src/b.gen.ts\n", "utf8");
      const second = await runScan({ path: root, languages: defaultLanguages, cacheDir });
      const ids = second.graph.nodes.map((n) => n.id);
      expect(ids).toContain("file:src/a.ts");
      expect(ids).not.toContain("file:src/b.gen.ts");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("unsupported lines surface as RIE1003 warnings in the run report", async () => {
    const root = await makeRepo();
    try {
      await writeFile(join(root, ".rieignore"), "!nope.ts\n", "utf8");
      const { report } = await runScan({ path: root, languages: defaultLanguages });
      expect(report.diagnostics.some((d) => d.code === "RIE1003")).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `pnpm --filter @priyanshu-dev0104/rie-core test -- rieignore discovery-predicate`
Expected: FAIL — `isExcludedPath` not exported; `.rieignore` scan tests fail (`file:src/b.gen.ts` still present).

- [ ] **Step 4: Implement — discovery predicate**

In `packages/core/src/pipeline/discovery.ts`, change the two constants to exported (keep values identical):

```ts
export const EXCLUDED_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  ".rie",
  ".turbo",
  "dist",
  "coverage",
]);

export const EXCLUDED_FILES: ReadonlySet<string> = new Set([".DS_Store"]);
```

Add below `matchesExclude` (which is already exported):

```ts
/**
 * The single exclusion predicate shared by discovery and the serve
 * watcher (spec: filter parity). True when any path segment is an
 * excluded directory, the basename is an excluded file, or a pattern
 * matches. `rel` is repo-relative POSIX.
 */
export function isExcludedPath(rel: string, exclude: readonly string[] = []): boolean {
  const segments = rel.split("/");
  const basename = segments[segments.length - 1] as string;
  if (segments.some((segment) => EXCLUDED_DIRS.has(segment))) return true;
  if (EXCLUDED_FILES.has(basename)) return true;
  return exclude.length > 0 && matchesExclude(rel, exclude);
}
```

Update the module docblock's deferred-work sentence (line ~4) from ".gitignore/.rieignore precedence and include/exclude globs land with the Phase 2 polish." to ".rieignore is consumed via `loadRieignore` (rieignore.ts); .gitignore precedence and full glob semantics land with the Phase 2 polish."

Note: the walk itself is unchanged — it already prunes `EXCLUDED_DIRS`/`EXCLUDED_FILES`/`matchesExclude`; the predicate exists so *event paths* get the identical decision.

- [ ] **Step 5: Implement — runScan merge**

In `packages/core/src/orchestrator/scan.ts`:

1. Add import: `import { loadRieignore } from "../pipeline/rieignore.js";`
2. Inside `runScan`'s `else` branch (path exists), immediately BEFORE the `// ① discovery` block, insert:

```ts
    // .rieignore merges into the effective exclude set — used for both
    // discovery and the cache versionKey, so editing .rieignore
    // invalidates correctly (exclude is analysis-affecting, ADR-009)
    const rieignore = await loadRieignore(options.path);
    diagnostics.push(...rieignore.diagnostics);
    const exclude = [...(options.exclude ?? []), ...rieignore.patterns];
```

3. Change the discovery call from `discoverFiles(options.path, options.exclude ?? [])` to `discoverFiles(options.path, exclude)`.
4. In `versionKey`, change `[...(options.exclude ?? [])].sort()` to `[...exclude].sort()`.
5. Update the doc comment on `ScanOptions.exclude` to note `.rieignore` patterns are merged in additively.

Also add to `packages/core/src/index.ts`:

```ts
export { EXCLUDED_DIRS, EXCLUDED_FILES, isExcludedPath, matchesExclude } from "./pipeline/discovery.js";
```

(Named export, not `*` — discovery has other internals like `discoverFiles` that stay pipeline-private.)

- [ ] **Step 6: Run tests to verify they pass**

Run: `pnpm --filter @priyanshu-dev0104/rie-core test -- rieignore discovery-predicate`
Expected: PASS.

- [ ] **Step 7: Run the whole core suite (regression: cache-key change is compatible — no `.rieignore` means identical key inputs)**

Run: `pnpm --filter @priyanshu-dev0104/rie-core test`
Expected: PASS — determinism/incremental property tests unaffected.

- [ ] **Step 8: Commit**

```bash
git add packages/core/src/orchestrator/scan.ts packages/core/src/pipeline/discovery.ts packages/core/src/index.ts packages/core/test/rieignore.test.ts packages/core/test/discovery-predicate.test.ts
git commit -m "feat(core): runScan honors .rieignore; export shared exclusion predicate for the watcher"
```

---

### Task 3: Refresh scheduler (debounce + serialization) in `apps/cli`

**Files:**
- Create: `apps/cli/src/mcp/watcher.ts` (scheduler half; Task 4 adds the fs.watch half to the same file)
- Test: `apps/cli/test/watcher.test.ts`

**Interfaces:**
- Consumes: nothing from this repo (pure timing/async logic).
- Produces: `createRefreshScheduler(opts: { debounceMs: number; run: () => Promise<void>; onError: (error: unknown) => void }): RefreshScheduler` where `RefreshScheduler = { notify(): void; close(): Promise<void> }`. Task 4's `startWatcher` composes it; tests drive it directly.

Semantics to implement (spec "Watcher behavior details"):
- Every `notify()` (re)starts the debounce timer; when it fires, one `run()` executes.
- If `notify()` fires the timer while a run is in flight, set a dirty flag — after the run finishes, exactly ONE follow-up run executes (regardless of how many notifies arrived).
- `run()` rejection → `onError(error)`; scheduler stays usable.
- `close()` clears any pending timer (pending run never starts) and awaits an in-flight run.

- [ ] **Step 1: Write the failing tests**

Create `apps/cli/test/watcher.test.ts`:

```ts
/**
 * Debounce coalescer + refresh serialization (spec tests 1, 3, 4, 7):
 * N events in a window → 1 rescan; events mid-scan → exactly one queued
 * follow-up; failures are fail-open; close clears pending work.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createRefreshScheduler } from "../src/mcp/watcher.js";

describe("createRefreshScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("N notifies within the window coalesce to one run (burst: 50 → 1)", async () => {
    const run = vi.fn(async () => {});
    const scheduler = createRefreshScheduler({ debounceMs: 300, run, onError: () => {} });
    for (let i = 0; i < 50; i++) {
      scheduler.notify();
      await vi.advanceTimersByTimeAsync(2);
    }
    await vi.advanceTimersByTimeAsync(300);
    expect(run).toHaveBeenCalledTimes(1);
    await scheduler.close();
  });

  test("notifies in two separate quiet windows run twice", async () => {
    const run = vi.fn(async () => {});
    const scheduler = createRefreshScheduler({ debounceMs: 300, run, onError: () => {} });
    scheduler.notify();
    await vi.advanceTimersByTimeAsync(300);
    scheduler.notify();
    await vi.advanceTimersByTimeAsync(300);
    expect(run).toHaveBeenCalledTimes(2);
    await scheduler.close();
  });

  test("events during a run queue exactly one follow-up", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolvePromise) => {
      release = resolvePromise;
    });
    let calls = 0;
    const run = vi.fn(async () => {
      calls++;
      if (calls === 1) await gate; // hold the first run open
    });
    const scheduler = createRefreshScheduler({ debounceMs: 300, run, onError: () => {} });

    scheduler.notify();
    await vi.advanceTimersByTimeAsync(300); // first run starts, blocked on gate
    expect(run).toHaveBeenCalledTimes(1);

    // three bursts arrive while the first run is in flight
    for (let i = 0; i < 3; i++) {
      scheduler.notify();
      await vi.advanceTimersByTimeAsync(300);
    }
    expect(run).toHaveBeenCalledTimes(1); // still just the blocked run

    release();
    await vi.advanceTimersByTimeAsync(0); // let the follow-up start
    await scheduler.close();
    expect(run).toHaveBeenCalledTimes(2); // exactly one follow-up
  });

  test("a rejecting run reports via onError and the scheduler stays usable", async () => {
    const errors: unknown[] = [];
    let shouldFail = true;
    const run = vi.fn(async () => {
      if (shouldFail) throw new Error("scan exploded");
    });
    const scheduler = createRefreshScheduler({ debounceMs: 300, run, onError: (e) => errors.push(e) });

    scheduler.notify();
    await vi.advanceTimersByTimeAsync(300);
    expect(errors).toHaveLength(1);

    shouldFail = false;
    scheduler.notify();
    await vi.advanceTimersByTimeAsync(300);
    expect(run).toHaveBeenCalledTimes(2); // recovered
    await scheduler.close();
  });

  test("close clears a pending debounce — the run never starts", async () => {
    const run = vi.fn(async () => {});
    const scheduler = createRefreshScheduler({ debounceMs: 300, run, onError: () => {} });
    scheduler.notify();
    await scheduler.close(); // before the window elapses
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @priyanshu-dev0104/rie-cli exec vitest run --config ../../vitest.config.ts test/watcher.test.ts`
Expected: FAIL — `createRefreshScheduler` does not exist. (Direct vitest here — this test imports `src/`, not `dist/`, so no build needed.)

- [ ] **Step 3: Implement the scheduler**

Create `apps/cli/src/mcp/watcher.ts`:

```ts
/**
 * Live watch for `rie serve --mcp` (spec: docs/superpowers/specs/
 * 2026-07-11-mcp-live-watch-design.md): fs.watch → shared exclusion
 * filter → debounce coalescer → serialized rescan against the open
 * store. Fail-open by contract — a watch or rescan error never tears
 * down the MCP loop; the server keeps answering from the last-good
 * graph. Built-in fs.watch by design (zero deps); chokidar is the
 * documented fallback if recursive coverage proves flaky.
 */

export interface RefreshScheduler {
  /** a relevant file event arrived — (re)start the quiet window */
  notify(): void;
  /** clear any pending window and await an in-flight run */
  close(): Promise<void>;
}

export function createRefreshScheduler(opts: {
  debounceMs: number;
  run: () => Promise<void>;
  onError: (error: unknown) => void;
}): RefreshScheduler {
  let timer: NodeJS.Timeout | undefined;
  let inflight: Promise<void> = Promise.resolve();
  let running = false;
  let dirty = false;

  function fire(): void {
    timer = undefined;
    if (running) {
      // mid-run events coalesce into exactly one follow-up
      dirty = true;
      return;
    }
    running = true;
    inflight = (async () => {
      do {
        dirty = false;
        try {
          await opts.run();
        } catch (error) {
          opts.onError(error); // fail-open: keep serving the last-good graph
        }
      } while (dirty);
      running = false;
    })();
  }

  return {
    notify(): void {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(fire, opts.debounceMs);
    },
    async close(): Promise<void> {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      dirty = false;
      await inflight;
    },
  };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @priyanshu-dev0104/rie-cli exec vitest run --config ../../vitest.config.ts test/watcher.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/cli/src/mcp/watcher.ts apps/cli/test/watcher.test.ts
git commit -m "feat(cli): debounce-coalescing refresh scheduler for serve watch mode"
```

---

### Task 4: `startWatcher` — fs.watch wrapper with the shared filter

**Files:**
- Modify: `apps/cli/src/mcp/watcher.ts` (append)
- Test: `apps/cli/test/watcher.test.ts` (append)

**Interfaces:**
- Consumes: `createRefreshScheduler` (Task 3); `isExcludedPath` from `@priyanshu-dev0104/rie-core` (Task 2).
- Produces: `startWatcher(opts: WatcherOptions): RepoWatcher | undefined` where `WatcherOptions = { root: string; debounceMs: number; getExclude: () => readonly string[]; rescan: () => Promise<void> }` and `RepoWatcher = { close(): Promise<void> }`. Returns `undefined` when watching is unavailable (fail-open — Task 5's serve continues without live refresh). `getExclude` is a callback so the filter always sees the current merged excludes (config + `.rieignore`, refreshed after each rescan by Task 5).

- [ ] **Step 1: Write the failing tests**

Append to `apps/cli/test/watcher.test.ts` (these use REAL timers and a real temp dir — put them in their own describe; add imports `import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";`, `import { tmpdir } from "node:os";`, `import { join } from "node:path";`, and add `startWatcher` to the existing `../src/mcp/watcher.js` import):

```ts
async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor: timed out");
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 25));
  }
}

describe("startWatcher (real fs events)", () => {
  test("a file change triggers rescan; excluded paths and .rie/ do not", async () => {
    const root = await mkdtemp(join(tmpdir(), "rie-watch-"));
    let rescans = 0;
    const watcher = startWatcher({
      root,
      debounceMs: 50,
      getExclude: () => ["vendor/**"],
      rescan: async () => {
        rescans++;
      },
    });
    expect(watcher).toBeDefined();
    try {
      await mkdir(join(root, ".rie"), { recursive: true });
      await mkdir(join(root, "vendor"), { recursive: true });
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 200));
      const baseline = rescans; // dir-creation events may have fired; measure from here

      // excluded events: no NEW rescan
      await writeFile(join(root, ".rie", "graph.db"), "x", "utf8");
      await writeFile(join(root, "vendor", "lib.js"), "x", "utf8");
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 300));
      expect(rescans).toBe(baseline);

      // a relevant event: exactly one more
      await writeFile(join(root, "app.ts"), "export const x = 1;\n", "utf8");
      await waitFor(() => rescans === baseline + 1);
    } finally {
      await watcher?.close();
      await rm(root, { recursive: true, force: true });
    }
  }, 15_000);

  test("a change to .rieignore itself triggers a rescan", async () => {
    const root = await mkdtemp(join(tmpdir(), "rie-watch-"));
    let rescans = 0;
    const watcher = startWatcher({
      root,
      debounceMs: 50,
      getExclude: () => [],
      rescan: async () => {
        rescans++;
      },
    });
    try {
      await writeFile(join(root, ".rieignore"), "vendor/\n", "utf8");
      await waitFor(() => rescans >= 1);
    } finally {
      await watcher?.close();
      await rm(root, { recursive: true, force: true });
    }
  }, 15_000);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @priyanshu-dev0104/rie-cli exec vitest run --config ../../vitest.config.ts test/watcher.test.ts`
Expected: FAIL — `startWatcher` is not exported.

- [ ] **Step 3: Implement startWatcher**

Append to `apps/cli/src/mcp/watcher.ts` (add imports at top: `import { watch } from "node:fs";` and `import { isExcludedPath } from "@priyanshu-dev0104/rie-core";`):

```ts
export interface WatcherOptions {
  root: string;
  debounceMs: number;
  /** current merged excludes (config ∪ .rieignore) — a callback so a rescan can refresh them */
  getExclude: () => readonly string[];
  rescan: () => Promise<void>;
}

export interface RepoWatcher {
  close(): Promise<void>;
}

/**
 * Returns undefined when the platform can't watch (e.g. Linux inotify
 * ENOSPC) — serve degrades to scan-at-startup with a one-time hint.
 */
export function startWatcher(opts: WatcherOptions): RepoWatcher | undefined {
  let watcher: ReturnType<typeof watch>;
  try {
    watcher = watch(opts.root, { recursive: true });
  } catch (error) {
    process.stderr.write(
      `rie: file watching unavailable (${error instanceof Error ? error.message : String(error)}); serving without live refresh\n` +
        "  hint: on Linux, raise fs.inotify.max_user_watches — or pass --no-watch to silence this\n",
    );
    return undefined;
  }

  const scheduler = createRefreshScheduler({
    debounceMs: opts.debounceMs,
    run: opts.rescan,
    onError: (error) => {
      process.stderr.write(
        `rie: watch rescan failed (${error instanceof Error ? error.message : String(error)}); serving last-good graph\n`,
      );
    },
  });

  watcher.on("change", (_eventType, filename) => {
    // both "change" and "rename" arrive here; editors' atomic saves and
    // create/delete surface as rename — all mark dirty
    if (filename === null || filename === undefined) {
      scheduler.notify(); // unknown path — assume relevant
      return;
    }
    const rel = filename.toString().replaceAll("\\", "/");
    // .rieignore edits are never filtered — new patterns apply next rescan
    if (rel === ".rieignore" || !isExcludedPath(rel, opts.getExclude())) {
      scheduler.notify();
    }
  });

  watcher.on("error", (error) => {
    // fail-open: log once, keep serving; the watcher may keep emitting
    process.stderr.write(`rie: file watcher error (${error.message}); live refresh may be degraded\n`);
  });

  return {
    async close(): Promise<void> {
      watcher.close();
      await scheduler.close();
    },
  };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @priyanshu-dev0104/rie-cli exec vitest run --config ../../vitest.config.ts test/watcher.test.ts`
Expected: PASS (7 tests). Note: `@priyanshu-dev0104/rie-core` must be built for the import to resolve — if it fails with a module-resolution error, run `pnpm build` first.

- [ ] **Step 5: Commit**

```bash
git add apps/cli/src/mcp/watcher.ts apps/cli/test/watcher.test.ts
git commit -m "feat(cli): fs.watch repo watcher with shared exclusion filter, fail-open"
```

---

### Task 5: Wire watch mode into `rie serve --mcp` (on by default)

**Files:**
- Modify: `apps/cli/src/commands/fresh.ts`
- Modify: `apps/cli/src/commands/serve.ts`
- Modify: `apps/cli/src/index.ts` (HELP_TEXT only)
- Test: covered by Task 6's e2e; this task must keep `apps/cli/test/mcp.test.ts` green.

**Interfaces:**
- Consumes: `startWatcher` (Task 4), `loadRieignore` from `@priyanshu-dev0104/rie-core` (Task 1), existing `openFreshStore`/`serveMcp`/`takeOption`.
- Produces: `FreshStore` grows two members — `rescan(): Promise<void>` (re-runs the same incremental scan; prints only `error`-severity diagnostics to avoid per-save warning spam) and `exclude(): readonly string[]` (current config ∪ `.rieignore` excludes, refreshed by each `rescan`). Serve flags: `--no-watch`, `--debounce <ms>` (default 300); `--no-scan` implies no watching.

- [ ] **Step 1: Extend fresh.ts**

Replace the body of `apps/cli/src/commands/fresh.ts` below the imports (add `import { loadRieignore, runScan } from "@priyanshu-dev0104/rie-core";` replacing the existing `runScan` import) with:

```ts
export interface FreshStore {
  store: SqliteGraphStore;
  /** current merged excludes (config ∪ .rieignore) for the watch filter */
  exclude(): readonly string[];
  /** re-run the same incremental scan (watch mode); errors-only diagnostics */
  rescan(): Promise<void>;
  close(): Promise<void>;
}

export async function openFreshStore(
  targetPath: string,
  opts?: { noScan?: boolean },
): Promise<FreshStore> {
  await access(targetPath); // never create .rie under a nonexistent target
  const store = new SqliteGraphStore();
  await store.open({ path: graphDbPath(targetPath) });

  let enable: string[] | undefined;
  let configExclude: string[] | undefined;
  let effectiveExclude: readonly string[] = [];

  const scan = async (errorsOnly: boolean): Promise<void> => {
    // runScan re-reads .rieignore itself; this read only refreshes the
    // watcher's event filter (spec: re-call after each rescan)
    const rieignore = await loadRieignore(targetPath);
    effectiveExclude = [...(configExclude ?? []), ...rieignore.patterns];
    const { report } = await runScan({
      path: targetPath,
      languages: enable ? ALL_LANGUAGES.filter((l) => enable.includes(l.id)) : ALL_LANGUAGES,
      ...(configExclude !== undefined ? { exclude: configExclude } : {}),
      store,
      cacheDir: join(targetPath, ".rie", "cache"),
    });
    for (const diagnostic of report.diagnostics) {
      if (errorsOnly && diagnostic.severity !== "error") continue;
      process.stderr.write(`${diagnostic.severity}: [${diagnostic.code}] ${diagnostic.message}\n`);
    }
  };

  if (opts?.noScan !== true) {
    // graph-consuming commands warn on config errors and continue with defaults
    const loaded = await loadConfig(targetPath);
    for (const diagnostic of loaded.diagnostics) {
      process.stderr.write(`${diagnostic.severity}: [${diagnostic.code}] ${diagnostic.message}\n`);
    }
    enable = loaded.config.languages?.enable;
    configExclude = loaded.config.discovery?.exclude;
    await scan(false);
  }

  return {
    store,
    exclude: () => effectiveExclude,
    rescan: () => scan(true),
    close: () => store.close(),
  };
}
```

(Every existing caller only uses `store`/`close`, so this is additive.)

- [ ] **Step 2: Rewrite serve.ts**

Replace `apps/cli/src/commands/serve.ts` contents:

```ts
/**
 * `rie serve --mcp [path]` (ADR-012): freshness-ensured MCP stdio server
 * over the persisted graph. Watch mode is ON by default (spec 2026-07-11):
 * debounced incremental rescans keep the shared store live; --no-watch
 * disables, --no-scan implies it (opting out of freshness opts out of
 * live refresh too).
 */
import { EXIT_CODES } from "@priyanshu-dev0104/rie-contracts";
import { serveMcp } from "../mcp/server.js";
import { startWatcher } from "../mcp/watcher.js";
import { parseTargetArgs, takeOption } from "./common.js";
import { openFreshStore } from "./fresh.js";

const DEFAULT_DEBOUNCE_MS = 300;

export async function runServeCommand(args: string[], engineVersion: string): Promise<number> {
  const argv = [...args]; // takeOption mutates
  if (!argv.includes("--mcp")) {
    process.stderr.write("rie serve: only --mcp is supported (ADR-012; HTTP is deferred)\n");
    return EXIT_CODES.usageError;
  }
  const noScan = argv.includes("--no-scan");
  const noWatch = argv.includes("--no-watch");
  const debounceRaw = takeOption(argv, "--debounce");
  const debounceMs = debounceRaw === undefined ? DEFAULT_DEBOUNCE_MS : Number(debounceRaw);
  if (!Number.isFinite(debounceMs) || debounceMs < 0) {
    process.stderr.write("rie serve: --debounce expects a non-negative number of milliseconds\n");
    return EXIT_CODES.usageError;
  }
  const { targetPath } = parseTargetArgs(
    argv.filter((a) => a !== "--mcp" && a !== "--no-scan" && a !== "--no-watch"),
  );

  const fresh = await openFreshStore(targetPath, { noScan });
  const watcher =
    noScan || noWatch
      ? undefined
      : startWatcher({
          root: targetPath,
          debounceMs,
          getExclude: () => fresh.exclude(),
          rescan: () => fresh.rescan(),
        });

  const shutdown = (): void => {
    void (async () => {
      await watcher?.close();
      await fresh.close();
      process.exit(0);
    })();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  try {
    await serveMcp(fresh.store, engineVersion);
    return EXIT_CODES.success;
  } finally {
    await watcher?.close();
    await fresh.close();
  }
}
```

- [ ] **Step 3: Update HELP_TEXT in `apps/cli/src/index.ts`**

Change the Usage line `rie serve --mcp [path]` to `rie serve --mcp [path] [--no-watch] [--debounce <ms>]`, and the command description line to:

```
  serve --mcp [path]  Serve the graph over MCP stdio; watches the repo and live-refreshes (--no-watch to disable)
```

- [ ] **Step 4: Build and run the existing CLI suite (regression)**

Run: `pnpm build && pnpm --filter @priyanshu-dev0104/rie-cli test`
Expected: PASS — `mcp.test.ts` still passes (its fixture server now watches; behavior of existing assertions unchanged). Watch out for the suite hanging: if a test leaks a serve process, the watcher must not keep the event loop pinned beyond `server.kill()` — the child dies with the kill, so no change expected.

- [ ] **Step 5: Commit**

```bash
git add apps/cli/src/commands/fresh.ts apps/cli/src/commands/serve.ts apps/cli/src/index.ts
git commit -m "feat(cli): rie serve --mcp watches by default (--no-watch, --debounce <ms>)"
```

---

### Task 6: End-to-end live-refresh test over the MCP wire

**Files:**
- Test: `apps/cli/test/watch-live.test.ts` (new)

**Interfaces:**
- Consumes: the built CLI (`apps/cli/dist/src/index.js`), `loadFixture` from `@priyanshu-dev0104/rie-testkit` (copies `fixtures/ts-small` to a temp dir), the JSON-RPC harness pattern from `apps/cli/test/mcp.test.ts`.
- Produces: nothing — proof the feature works end-to-end (spec test 2 + the `--no-watch` negative).

- [ ] **Step 1: Write the e2e test**

Create `apps/cli/test/watch-live.test.ts`:

```ts
/**
 * Live watch e2e (spec test 2): with watch on (default), an edit to a
 * fixture file becomes visible to MCP query_graph without restarting the
 * server. With --no-watch, it does not (queries answer from the startup
 * scan only). Wire harness mirrors mcp.test.ts.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadFixture } from "@priyanshu-dev0104/rie-testkit";
import { describe, expect, test } from "vitest";

const cliEntry = fileURLToPath(new URL("../dist/src/index.js", import.meta.url));

interface McpClient {
  send(method: string, params?: unknown): Promise<Record<string, unknown>>;
  kill(): void;
}

function startServer(extraArgs: string[], root: string): McpClient {
  const server: ChildProcess = spawn(
    "node",
    [cliEntry, "serve", "--mcp", ...extraArgs, "--debounce", "100", root],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
  let nextId = 1;
  const pending = new Map<number, (response: unknown) => void>();
  let buffer = "";
  server.stdout?.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.trim() !== "") {
        const parsed = JSON.parse(line) as { id?: number };
        if (parsed.id !== undefined && pending.has(parsed.id)) {
          pending.get(parsed.id)?.(parsed);
          pending.delete(parsed.id);
        }
      }
      newline = buffer.indexOf("\n");
    }
  });
  return {
    send(method, params) {
      const id = nextId++;
      const message = `${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) })}\n`;
      return new Promise((resolvePromise) => {
        pending.set(id, (response) => resolvePromise(response as Record<string, unknown>));
        server.stdin?.write(message);
      });
    },
    kill() {
      server.kill();
    },
  };
}

async function initialize(client: McpClient): Promise<void> {
  await client.send("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "watch-live-test", version: "0" },
  });
}

async function searchHas(client: McpClient, needle: string): Promise<boolean> {
  const response = await client.send("tools/call", {
    name: "query_graph",
    arguments: { expr: `search ${needle}` },
  });
  return JSON.stringify(response).includes(needle);
}

describe("serve --mcp live watch", () => {
  test("an edited file becomes queryable without restart", async () => {
    const fixture = await loadFixture("ts-small");
    const client = startServer([], fixture.root);
    try {
      await initialize(client);
      expect(await searchHas(client, "liveWatchProbe")).toBe(false);

      await appendFile(
        join(fixture.root, "src", "util", "format.ts"),
        "\nexport function liveWatchProbe(): number {\n  return 42;\n}\n",
        "utf8",
      );

      // poll until the debounced rescan lands (spec: no restart needed)
      let found = false;
      for (let attempt = 0; attempt < 60 && !found; attempt++) {
        await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
        found = await searchHas(client, "liveWatchProbe");
      }
      expect(found).toBe(true);
    } finally {
      client.kill();
      await fixture.cleanup();
    }
  }, 60_000);

  test("--no-watch: edits stay invisible (startup scan only)", async () => {
    const fixture = await loadFixture("ts-small");
    const client = startServer(["--no-watch"], fixture.root);
    try {
      await initialize(client);
      await appendFile(
        join(fixture.root, "src", "util", "format.ts"),
        "\nexport function noWatchProbe(): number {\n  return 7;\n}\n",
        "utf8",
      );
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 3000));
      expect(await searchHas(client, "noWatchProbe")).toBe(false);
    } finally {
      client.kill();
      await fixture.cleanup();
    }
  }, 60_000);
});
```

- [ ] **Step 2: Build, then run the e2e**

Run: `pnpm build && pnpm --filter @priyanshu-dev0104/rie-cli exec vitest run --config ../../vitest.config.ts test/watch-live.test.ts`
Expected: PASS (2 tests). If the first test times out, debug order: (1) does stderr show a rescan error line? (2) does `rie scan` on the temp fixture pick up the appended function at all? (3) is the fs event arriving (add a temporary stderr print in the watcher's change handler)?

- [ ] **Step 3: Run the full repo gate**

Run: `pnpm lint && pnpm typecheck && pnpm test && pnpm build`
Expected: all green.

- [ ] **Step 4: Commit**

```bash
git add apps/cli/test/watch-live.test.ts
git commit -m "test(cli): e2e — MCP queries see live edits under watch mode; --no-watch stays static"
```

---

### Task 7: Documentation

**Files:**
- Modify: `docs/08-CLI/Commands.md` (serve section)
- Modify: `docs/10-ArchitectureDecisionRecords/ADR-012-Distribution-and-MCP.md` (addendum)
- Modify: `docs/06-Pipeline/RepositoryDiscovery.md` (`.rieignore` section)

**Interfaces:** none — prose only. Read each file's existing structure first and match its heading style and tone; the content below is the substance to convey, adapted to each file's conventions.

- [ ] **Step 1: Commands.md — update the serve entry**

In the `serve` section, document: watch-on-by-default behavior (debounced incremental rescans against the open store; MCP queries always answer from current repo state), `--no-watch`, `--debounce <ms>` (default 300), and that `--no-scan` implies `--no-watch`. One short paragraph plus the flags.

- [ ] **Step 2: ADR-012 — add an addendum section**

Append a dated addendum (2026-07-11): serve is now live-refreshing by default. Decision: built-in `fs.watch(root, { recursive: true })` (zero dependencies, Node 20+ recursive support on all three platforms); chokidar is the documented fallback if recursive coverage or inotify limits bite — trigger conditions, not installed. Fail-open contract mirrors `rie hook`. Reference the spec file path.

- [ ] **Step 3: RepositoryDiscovery.md — document `.rieignore` v1**

Add a `.rieignore` section: root-level file, one pattern per line, `#` comments; the three supported forms and their normalization (table from the spec); additive union with built-in excludes and config `discovery.exclude` (no un-ignore); unsupported lines → `RIE1003` warning, skipped; full gitignore semantics deferred (update the existing "Phase 2 polish" sentence to point here).

- [ ] **Step 4: Docs lint + commit**

Run: `pnpm lint`
Expected: PASS.

```bash
git add docs/08-CLI/Commands.md docs/10-ArchitectureDecisionRecords/ADR-012-Distribution-and-MCP.md docs/06-Pipeline/RepositoryDiscovery.md
git commit -m "docs: serve live-watch mode (ADR-012 addendum) and .rieignore v1 semantics"
```

---

## Self-Review Notes (done at planning time)

- **Spec coverage:** loader (T1), scan merge + cache key + incremental removal (T2), debounce/serialize/fail-open (T3), watch + filter + `.rieignore` self-watch + ENOSPC (T4), serve default-on + flags + shutdown (T5), wire e2e + `--no-watch` (T6), all three doc updates (T7). Spec test 7 (shutdown clears pending timer) is T3's last unit test; signal handlers are T5.
- **Type consistency:** `RieignoreResult`, `FreshStore.{exclude,rescan}`, `WatcherOptions`, `RefreshScheduler` names match across tasks.
- **Known risk:** `fs.watch` recursive on Linux CI — if T4's real-fs tests flake there, that is precisely the spec's documented trigger for fallback B (chokidar); do not paper over with retries.
