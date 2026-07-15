/**
 * node:sqlite emits an ExperimentalWarning on Node <24; for end users of the
 * CLI that reads as "something is wrong" on every invocation (the exact class
 * of noise the 2026-07-14 field report dinged). Suppress that one warning
 * only — everything else still reaches the default handler. Must be the
 * FIRST import of the composition root so it runs before the store loads.
 */
const originalEmitWarning = process.emitWarning.bind(process);

process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const text = typeof warning === "string" ? warning : warning.message;
  if (text.includes("SQLite is an experimental feature")) return;
  (originalEmitWarning as (w: string | Error, ...r: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

export {};
