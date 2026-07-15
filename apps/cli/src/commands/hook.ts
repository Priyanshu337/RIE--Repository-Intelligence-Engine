/**
 * `rie hook <install|uninstall|status>` (ADR-012): post-commit +
 * post-checkout incremental rescans so the graph never goes stale.
 * Fail-open by contract (FR-dist-3): a hook failure never blocks git.
 * Hook files are marker-owned (shell-comment markers), so user hooks
 * survive install/uninstall byte-identically.
 */
import { existsSync } from "node:fs";
import { chmod, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { EXIT_CODES } from "@ri-engine/rie-contracts";
import { graphDbPath, parseTargetArgs } from "./common.js";

const HOOKS = ["post-commit", "post-checkout"] as const;

const BEGIN = "# rie:begin hook v1";
const END = "# rie:end";
const BLOCK = `${BEGIN}
# incremental rescan keeps the knowledge graph fresh (ADR-009/ADR-012);
# always fail-open — a hook failure must never block the git operation
command -v rie >/dev/null 2>&1 && rie scan >/dev/null 2>&1 || true
${END}`;

function withBlock(existing: string | undefined): string {
  if (existing === undefined || existing.trim() === "") {
    return `#!/bin/sh\n\n${BLOCK}\n`;
  }
  if (existing.includes(BEGIN)) return existing; // idempotent
  const base = existing.endsWith("\n") ? existing : `${existing}\n`;
  return `${base}\n${BLOCK}\n`;
}

function withoutBlock(existing: string): string | undefined {
  const start = existing.indexOf(BEGIN);
  if (start === -1) return existing;
  const endIdx = existing.indexOf(END, start);
  let head = existing.slice(0, start);
  let tail = existing.slice(endIdx + END.length);
  if (tail.startsWith("\n")) tail = tail.slice(1);
  if (head.endsWith("\n\n")) head = head.slice(0, -1);
  const result = head + tail;
  return result.trim() === "" || result.trim() === "#!/bin/sh" ? undefined : result;
}

/** read all of stdin (the PreToolUse hook payload) */
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * `rie hook pre-tool-use` (field report I13): assistant steering. Reads the
 * PreToolUse JSON on stdin; when the repo has a graph and the Grep/Glob
 * pattern looks like a plain identifier, suggests the concrete graph query
 * that answers it structurally. ALWAYS exits 0 and never blocks the tool —
 * every failure path is silence.
 */
async function runPreToolUseHook(targetPath: string): Promise<number> {
  try {
    if (!existsSync(graphDbPath(targetPath))) return EXIT_CODES.success;
    const payload = JSON.parse(await readStdin()) as {
      tool_input?: { pattern?: unknown };
    };
    const pattern = payload.tool_input?.pattern;
    // only steer on bare identifiers — a real regex means the user wants grep
    if (typeof pattern !== "string" || !/^[A-Za-z_$][\w$]*$/.test(pattern)) {
      return EXIT_CODES.success;
    }
    const context =
      `This repository has a RIE knowledge graph that may answer this faster than Grep: ` +
      `try \`rie query 'search ${pattern}'\` or \`rie query 'callers of ${pattern} depth 2'\` ` +
      `(or the MCP query_graph tool).`;
    process.stdout.write(
      `${JSON.stringify({
        hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: context },
      })}\n`,
    );
    return EXIT_CODES.success;
  } catch {
    return EXIT_CODES.success; // fail-open by contract
  }
}

export async function runHookCommand(args: string[]): Promise<number> {
  const [subcommand, ...rest] = args;
  const { targetPath } = parseTargetArgs(rest);
  if (subcommand === "pre-tool-use") return runPreToolUseHook(targetPath);
  const hooksDir = join(targetPath, ".git", "hooks");

  if (!existsSync(join(targetPath, ".git"))) {
    process.stderr.write(`rie hook: ${targetPath} is not a git repository\n`);
    return EXIT_CODES.runtimeFailure;
  }

  switch (subcommand) {
    case "install": {
      for (const hook of HOOKS) {
        const path = join(hooksDir, hook);
        const existing = existsSync(path) ? await readFile(path, "utf8") : undefined;
        const next = withBlock(existing);
        if (next !== existing) {
          await writeFile(path, next, "utf8");
          process.stderr.write(`installed  ${path}\n`);
        }
        await chmod(path, 0o755);
      }
      return EXIT_CODES.success;
    }
    case "uninstall": {
      for (const hook of HOOKS) {
        const path = join(hooksDir, hook);
        if (!existsSync(path)) continue;
        const existing = await readFile(path, "utf8");
        const next = withoutBlock(existing);
        if (next === existing) continue;
        if (next === undefined) {
          await unlink(path);
          process.stderr.write(`removed    ${path}\n`);
        } else {
          await writeFile(path, next, "utf8");
          process.stderr.write(`restored   ${path}\n`);
        }
      }
      return EXIT_CODES.success;
    }
    case "status": {
      for (const hook of HOOKS) {
        const path = join(hooksDir, hook);
        const installed = existsSync(path) && (await readFile(path, "utf8")).includes(BEGIN);
        process.stdout.write(`${hook.padEnd(14)} ${installed ? "installed" : "not installed"}\n`);
      }
      const fresh = existsSync(graphDbPath(targetPath));
      process.stdout.write(
        `graph          ${fresh ? "graph present (.rie/graph.db)" : "no graph — run `rie scan`"}\n`,
      );
      return EXIT_CODES.success;
    }
    default:
      process.stderr.write("Usage: rie hook <install|uninstall|status> [-C dir]\n");
      return EXIT_CODES.usageError;
  }
}
