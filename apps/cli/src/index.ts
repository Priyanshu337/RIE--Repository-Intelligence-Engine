#!/usr/bin/env node
/**
 * The `rie` composition root (docs/12-Engineering-Standards/ProjectStructure.md):
 * concrete store, language adapters, and first-party plugins are injected
 * here, never inside @priyanshu-dev0104/rie-core. Command dispatch is a small hand-rolled
 * switch; a proper parser is worth it once the surface grows further (M4).
 */
import { EXIT_CODES } from "@priyanshu-dev0104/rie-contracts";
import { runConfigCommand } from "./commands/config.js";
import { runContextCommand } from "./commands/context.js";
import { runGraphCommand } from "./commands/graph.js";
import { runHookCommand } from "./commands/hook.js";
import { runInstallCommand, runUninstallCommand } from "./commands/install.js";
import { runPluginsCommand } from "./commands/plugins.js";
import { runQueryCommand } from "./commands/query.js";
import { runReportCommand } from "./commands/report.js";
import { runScanCommand } from "./commands/scan.js";
import { runServeCommand } from "./commands/serve.js";

const ENGINE_VERSION = "0.0.0";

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
  report [path]       Deterministic repo summary: hubs, clusters, entry points (report/v1)
  graph stats [path]  Node/edge counts and top hubs of the persisted graph
  graph path <a> <b>  Shortest path between two nodes (id, symbol, or module)
  graph show <ref>    One node in detail: fields + neighbors by edge type
  serve --mcp [path]  Serve the graph over MCP stdio; watches the repo and live-refreshes (--no-watch to disable)
  plugins <sub>       List or run plugins incl. config extensions (list|run <name>)
  install             Install RIE into AI assistants (--platform <id> | --all | --list | --check)
  uninstall           Reverse an install (byte-identical restore)
  hook <sub>          Git post-commit/post-checkout incremental rescan (install|uninstall|status)
  config <sub>        Show or validate rie.config.json (show|validate)

Global options:
  -C, --cwd <dir>  Run as if in <dir>
  --json           Machine-readable output
  --no-scan        Skip the freshness scan (graph-consuming commands)
  --version        Print the engine version
  --help           Print this help
`;

async function main(argv: string[]): Promise<number> {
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
    default:
      process.stderr.write(`rie: unknown command "${command}"\n\n${HELP_TEXT}`);
      return EXIT_CODES.usageError;
  }
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(`rie: unexpected internal error\n${detail}\n`);
    process.exitCode = EXIT_CODES.runtimeFailure;
  });
