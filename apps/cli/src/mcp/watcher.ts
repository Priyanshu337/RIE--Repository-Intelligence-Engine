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
  /**
   * Clear any pending window and await an in-flight run. A follow-up
   * queued by mid-run events is deliberately dropped: shutdown stays
   * fast, and freshness-on-read (FR-cli-3) heals any staleness on the
   * next graph-consuming command.
   */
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
