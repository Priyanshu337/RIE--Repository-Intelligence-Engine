import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProgress } from "../src/pipeline/progress.js";

describe("progress reporter (field report I7)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const stream = (writes: string[]) => ({ isTTY: true, write: (s: string) => (writes.push(s), true) });

  it("stays silent under the 2s threshold", () => {
    const writes: string[] = [];
    const p = createProgress({ label: "scanning", total: 100, stream: stream(writes) });
    p.tick(50);
    vi.advanceTimersByTime(1900);
    p.done();
    expect(writes).toEqual([]);
  });

  it("renders count, total, and percent once past the threshold", () => {
    const writes: string[] = [];
    const p = createProgress({ label: "scanning", total: 1869, stream: stream(writes) });
    p.tick(1200);
    vi.advanceTimersByTime(2600);
    expect(writes.join("")).toMatch(/scanning: 1,200\/1,869 .*64%/);
    p.done();
  });

  it("renders elapsed seconds when the total is unknown", () => {
    const writes: string[] = [];
    const p = createProgress({ label: "computing stats", stream: stream(writes) });
    p.tick();
    vi.advanceTimersByTime(3100);
    expect(writes.join("")).toMatch(/computing stats… \ds/);
    p.done();
  });

  it("done() clears the line and stops the timer", () => {
    const writes: string[] = [];
    const p = createProgress({ label: "scanning", total: 10, stream: stream(writes) });
    p.tick(5);
    vi.advanceTimersByTime(2600);
    p.done();
    const countAfterDone = writes.length;
    vi.advanceTimersByTime(5000);
    expect(writes.length).toBe(countAfterDone);
    expect(writes.at(-1)).toMatch(/\r\s+\r|\x1b\[2K/); // line cleared
  });

  it("non-TTY streams get plain newline lines, not rewrites", () => {
    const writes: string[] = [];
    const p = createProgress({
      label: "scanning",
      total: 100,
      stream: { isTTY: false, write: (s: string) => (writes.push(s), true) },
    });
    p.tick(50);
    vi.advanceTimersByTime(2600);
    p.done();
    for (const w of writes) {
      expect(w.includes("\r")).toBe(false);
    }
  });
});
