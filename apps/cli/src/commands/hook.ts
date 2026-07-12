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
import { EXIT_CODES } from "@priyanshu-dev0104/rie-contracts";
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

export async function runHookCommand(args: string[]): Promise<number> {
  const [subcommand, ...rest] = args;
  const { targetPath } = parseTargetArgs(rest);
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
