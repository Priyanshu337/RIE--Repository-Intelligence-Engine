/**
 * Live watch for `rie serve --mcp` (spec: docs/superpowers/specs/
 * 2026-07-11-mcp-live-watch-design.md): fs.watch → shared exclusion
 * filter → debounce coalescer → serialized rescan against the open
 * store. Fail-open by contract — a watch or rescan error never tears
 * down the MCP loop; the server keeps answering from the last-good
 * graph. Built-in fs.watch by design (zero deps); chokidar is the
 * documented fallback if recursive coverage proves flaky.
 */

import { watch } from "node:fs";
import { isExcludedPath } from "@priyanshu-dev0104/rie-core";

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

export interface WatcherOptions {
  root: string;
  debounceMs: number;
  /** current merged excludes (config ∪ .rieignore) — a callback so a rescan can refresh them */
  getExclude: () => readonly string[];
  rescan: () => Promise<void>;
  /**
   * ancestor dirs whose .rieignore files govern this scan root (v1.1 walk,
   * `rieignoreSearchDirs(root).slice(1)`). They sit OUTSIDE the recursive
   * root watch, so each gets a non-recursive dir watch — dir-level survives
   * editors' atomic rename-replace and catches file creation/deletion. The
   * set is computed once at startup; a .git boundary appearing mid-serve
   * rewires on restart.
   */
  ancestorRieignoreDirs?: readonly string[];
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
    process.stderr.write(
      `rie: file watcher error (${error.message}); live refresh may be degraded\n`,
    );
  });

  const ancestorWatchers: Array<ReturnType<typeof watch>> = [];
  for (const dir of opts.ancestorRieignoreDirs ?? []) {
    try {
      const ancestorWatcher = watch(dir);
      ancestorWatcher.on("change", (_eventType, filename) => {
        if (filename === null || filename === undefined || filename.toString() === ".rieignore") {
          scheduler.notify();
        }
      });
      ancestorWatcher.on("error", () => {
        // fail-open — ancestor coverage degrades, the root watch keeps working
      });
      ancestorWatchers.push(ancestorWatcher);
    } catch {
      // fail-open — an unwatchable ancestor never blocks serving
    }
  }

  return {
    async close(): Promise<void> {
      for (const ancestorWatcher of ancestorWatchers) ancestorWatcher.close();
      watcher.close();
      await scheduler.close();
    },
  };
}
