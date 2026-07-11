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
