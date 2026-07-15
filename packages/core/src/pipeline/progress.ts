/**
 * Progress reporting for long operations (field report I7): silent for the
 * first `delayMs` so fast runs stay clean, then one stderr status line —
 * rewritten in place on TTYs, plain appended lines elsewhere. A user must
 * never be unable to distinguish "working" from "hung".
 */
export interface ProgressStream {
  isTTY?: boolean;
  write(s: string): boolean;
}

export interface ProgressOptions {
  /** e.g. "scanning" — rendered as `scanning: 1,200/1,869 files (64%)` */
  label: string;
  /** omit when unknown — renders elapsed time instead of a percentage */
  total?: number;
  stream?: ProgressStream;
  /** render interval once visible (default 500ms) */
  intervalMs?: number;
  /** silence threshold (default 2000ms) */
  delayMs?: number;
}

export interface Progress {
  tick(n?: number): void;
  done(): void;
}

const nf = new Intl.NumberFormat("en-US");

export function createProgress(opts: ProgressOptions): Progress {
  const stream: ProgressStream = opts.stream ?? process.stderr;
  const intervalMs = opts.intervalMs ?? 500;
  const delayMs = opts.delayMs ?? 2000;
  const isTty = stream.isTTY === true;
  const startedAt = Date.now();

  let count = 0;
  let visible = false;
  let lastNonTtyPercent = -1;
  let timer: ReturnType<typeof setInterval> | undefined;

  const render = (): void => {
    if (Date.now() - startedAt < delayMs) return;
    let line: string;
    if (opts.total !== undefined && opts.total > 0) {
      const pct = Math.floor((count / opts.total) * 100);
      if (!isTty) {
        // non-TTY: only log every 10% to keep CI logs readable
        const bucket = Math.floor(pct / 10);
        if (bucket === lastNonTtyPercent) return;
        lastNonTtyPercent = bucket;
      }
      line = `${opts.label}: ${nf.format(count)}/${nf.format(opts.total)} (${pct}%)`;
    } else {
      const seconds = Math.floor((Date.now() - startedAt) / 1000);
      line = `${opts.label}… ${seconds}s`;
    }
    visible = true;
    stream.write(isTty ? `\r\x1b[2K${line}` : `${line}\n`);
  };

  const ensureTimer = (): void => {
    if (timer !== undefined) return;
    timer = setInterval(render, intervalMs);
    // never keep the process alive just for a progress line
    if (typeof timer === "object" && "unref" in timer) timer.unref();
  };

  return {
    tick(n = 1): void {
      count += n;
      ensureTimer();
    },
    done(): void {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
      if (visible && isTty) stream.write("\r\x1b[2K");
      visible = false;
    },
  };
}
