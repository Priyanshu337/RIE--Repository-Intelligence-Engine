#!/usr/bin/env node
/**
 * The `rie` composition root (docs/12-Engineering-Standards/ProjectStructure.md):
 * concrete store, language adapters, and first-party plugins are injected
 * here, never inside @ri-engine/rie-core. Command dispatch is a small hand-rolled
 * switch; a proper parser is worth it once the surface grows further (M4).
 */
import "./suppress-sqlite-warning.js";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { EXIT_CODES } from "@ri-engine/rie-contracts";
import { runConfigCommand } from "./commands/config.js";
import { runContextCommand } from "./commands/context.js";
import { runBenchmarkCommand } from "./commands/benchmark.js";
import { runDoctorCommand } from "./commands/doctor.js";
import { runGraphCommand } from "./commands/graph.js";
import { runHookCommand } from "./commands/hook.js";
import { runInstallCommand, runUninstallCommand } from "./commands/install.js";
import { runPluginsCommand } from "./commands/plugins.js";
import { runQueryCommand } from "./commands/query.js";
import { runReportCommand } from "./commands/report.js";
import { runScanCommand } from "./commands/scan.js";
import { runServeCommand } from "./commands/serve.js";

/** own package.json: ../../ from compiled dist/src/, ../ from src/ under vitest */
function readOwnVersion(): string {
  const require = createRequire(import.meta.url);
  for (const rel of ["../../package.json", "../package.json"]) {
    try {
      const pkg = require(rel) as { name?: string; version?: string };
      if (pkg.name === "@ri-engine/rie-cli" && pkg.version !== undefined) return pkg.version;
    } catch {
      // candidate path does not exist in this layout — try the next
    }
  }
  return "unknown";
}

export const ENGINE_VERSION: string = readOwnVersion();

/** node:sqlite needs >=22.13 (unflagged); 24+ is where it is stable (rie doctor says so) */
const REQUIRED_NODE = { major: 22, minor: 13 };

export function assertSupportedNode(current: string = process.versions.node): string | null {
  const [majorRaw, minorRaw] = current.split(".");
  const major = Number(majorRaw);
  const minor = Number(minorRaw ?? 0);
  if (!Number.isFinite(major)) return null; // unparseable — do not block
  if (major > REQUIRED_NODE.major) return null;
  if (major === REQUIRED_NODE.major && minor >= REQUIRED_NODE.minor) return null;
  return (
    `rie requires Node >=${REQUIRED_NODE.major}.${REQUIRED_NODE.minor} but is running on ${current}.\n` +
    "Your PATH may resolve a different node than the one rie was installed with.\n" +
    "Fix: switch versions (e.g. `nvm use 24`) or run `rie doctor` for details."
  );
}

const HELP_TEXT = `rie — Repository Intelligence Engine

Usage:
  rie scan [path] [options]
  rie context [--for <q>] [--focus <ref>]... [path] [options]
  rie query '<expr>' [options]
  rie report [path] [-o <file>] [options]
  rie graph stats [path] [options]
  rie graph path <a> <b> [path] [options]
  rie graph show <ref> [path] [options]
  rie serve --mcp [path] [--no-watch] [--debounce <ms>]

Commands:
  scan [path]         Scan a repository, build + persist its knowledge graph
  context             Generate a structure-aware AI context bundle (ai-context/v1)
  query '<expr>'      Run a bounded graph query (callers of X, search Y, ...)
  report [path]       Deterministic repo summary: hubs, communities, entry points (report/v1)
                      --html writes a self-contained offline page (-o <file> to name it)
  graph stats [path]  Node/edge counts and top hubs of the persisted graph
  graph path <a> <b>  Shortest path between two nodes (id, symbol, or module)
  graph show <ref>    One node in detail: fields + neighbors by edge type
  serve --mcp [path]  Serve the graph over MCP stdio; watches the repo and live-refreshes (--no-watch to disable)
  plugins <sub>       List or run plugins incl. config extensions (list|run <name>)
  install             Install RIE into AI assistants (--platform <id> | --all | --list | --check)
  uninstall           Reverse an install (byte-identical restore)
  hook <sub>          Git rescan hooks (install|uninstall|status) + pre-tool-use steering (stdin JSON)
  config <sub>        Show or validate rie.config.json (show|validate)
  doctor [--fix]      Check node version, sqlite, graph integrity, stale locks
  benchmark [path]    Context-token reduction vs naively dumping all parsed files (--for <q>)

Global options:
  -C, --cwd <dir>  Run as if in <dir>
  --json           Machine-readable output
  --no-scan        Skip the freshness scan (graph-consuming commands)
  --version        Print the engine version
  --help           Print this help

Ignores:
  .rieignore + .gitignore are honored (full gitignore syntax incl. !negation).
  Defaults exclude node_modules, .git, .rie, dist, build, out, .next, .turbo,
  coverage, .cache, graphify-out, *.tsbuildinfo, and similar; re-include with
  e.g. "!out/" in .rieignore. Disable .gitignore via rie.config.json
  discovery.respectGitignore=false.
`;

async function main(argv: string[]): Promise<number> {
  const nodeProblem = assertSupportedNode();
  if (nodeProblem !== null) {
    process.stderr.write(`${nodeProblem}\n`);
    return EXIT_CODES.runtimeFailure;
  }

  if (argv.includes("--version")) {
    process.stdout.write(`${ENGINE_VERSION}\n`);
    return EXIT_CODES.success;
  }

  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    process.stdout.write(HELP_TEXT);
    return EXIT_CODES.success;
  }

  const [command, ...rest] = argv;
  switch (command) {
    case "scan":
      return runScanCommand(rest);
    case "context":
      return runContextCommand(rest);
    case "query":
      return runQueryCommand(rest);
    case "report":
      return runReportCommand(rest);
    case "graph":
      return runGraphCommand(rest);
    case "serve":
      return runServeCommand(rest, ENGINE_VERSION);
    case "plugins":
      return runPluginsCommand(rest);
    case "config":
      return runConfigCommand(rest);
    case "hook":
      return runHookCommand(rest);
    case "install":
      return runInstallCommand(rest);
    case "uninstall":
      return runUninstallCommand(rest);
    case "doctor":
      return runDoctorCommand(rest);
    case "benchmark":
      return runBenchmarkCommand(rest);
    default:
      process.stderr.write(`rie: unknown command "${command}"\n\n${HELP_TEXT}`);
      return EXIT_CODES.usageError;
  }
}

/** run only when executed as the entrypoint (bin shims symlink, hence realpath) — never on import (tests) */
function isEntrypoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntrypoint()) {
  // Ctrl-C must read as an interruption, not success (field report I7).
  // `serve` installs its own graceful-shutdown handler first; only exit
  // here when nobody else claimed the signal.
  process.on("SIGINT", () => {
    if (process.listenerCount("SIGINT") <= 1) {
      process.stderr.write("\nrie: interrupted\n");
      process.exit(130);
    }
  });
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      if (error instanceof Error && error.name === "RieLockError") {
        process.stderr.write(`rie: ${error.message}\n`);
        process.exitCode = EXIT_CODES.runtimeFailure;
        return;
      }
      const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
      process.stderr.write(`rie: unexpected internal error\n${detail}\n`);
      process.exitCode = EXIT_CODES.runtimeFailure;
    });
}
