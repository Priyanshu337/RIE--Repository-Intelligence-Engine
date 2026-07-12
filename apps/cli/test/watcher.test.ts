/**
 * Debounce coalescer + refresh serialization (spec tests 1, 3, 4, 7):
 * N events in a window → 1 rescan; events mid-scan → exactly one queued
 * follow-up; failures are fail-open; close clears pending work.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createRefreshScheduler, startWatcher } from "../src/mcp/watcher.js";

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
    const scheduler = createRefreshScheduler({
      debounceMs: 300,
      run,
      onError: (e) => errors.push(e),
    });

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

  test("close during an in-flight run drops the queued follow-up (intentional: freshness-on-read heals it)", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolvePromise) => {
      release = resolvePromise;
    });
    let calls = 0;
    const run = vi.fn(async () => {
      calls++;
      if (calls === 1) await gate;
    });
    const scheduler = createRefreshScheduler({ debounceMs: 300, run, onError: () => {} });

    scheduler.notify();
    await vi.advanceTimersByTimeAsync(300); // first run starts, blocked on gate
    scheduler.notify();
    await vi.advanceTimersByTimeAsync(300); // queues a follow-up (dirty)
    expect(run).toHaveBeenCalledTimes(1);

    release();
    await scheduler.close(); // close races the dirty flag — follow-up must NOT run
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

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

  test("ancestor .rieignore edits trigger a rescan; unrelated ancestor files do not", async () => {
    const repo = await mkdtemp(join(tmpdir(), "rie-watch-anc-"));
    const scanRoot = join(repo, "apps", "web");
    await mkdir(scanRoot, { recursive: true });
    await writeFile(join(repo, ".rieignore"), "vendor/\n", "utf8");
    let rescans = 0;
    const watcher = startWatcher({
      root: scanRoot,
      debounceMs: 50,
      getExclude: () => [],
      rescan: async () => {
        rescans++;
      },
      ancestorRieignoreDirs: [join(repo, "apps"), repo],
    });
    expect(watcher).toBeDefined();
    try {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 200));
      const baseline = rescans;

      // an unrelated ancestor file: no NEW rescan
      await writeFile(join(repo, "README.md"), "hi\n", "utf8");
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 300));
      expect(rescans).toBe(baseline);

      // editing the existing ancestor .rieignore: rescan
      await writeFile(join(repo, ".rieignore"), "vendor/\ngenerated/\n", "utf8");
      await waitFor(() => rescans >= baseline + 1);

      // creating a NEW .rieignore in a watched ancestor dir: rescan
      const afterEdit = rescans;
      await writeFile(join(repo, "apps", ".rieignore"), "tmp/\n", "utf8");
      await waitFor(() => rescans >= afterEdit + 1);
    } finally {
      await watcher?.close();
      await rm(repo, { recursive: true, force: true });
    }
  }, 15_000);
});
