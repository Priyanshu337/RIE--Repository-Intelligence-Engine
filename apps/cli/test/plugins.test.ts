/**
 * `rie plugins list|run` + extension discovery (ADR-002): a third-party
 * plugin in <50 LOC, loaded from config, runs through the capability-gated
 * host — the V1 "extensible from day one" exit made literal.
 */
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { loadFixture } from "@priyanshu-dev0104/rie-testkit";
import { describe, expect, test } from "vitest";

const execFileAsync = promisify(execFile);
const cliEntry = fileURLToPath(new URL("../dist/src/index.js", import.meta.url));

async function rie(args: string[]) {
  return execFileAsync("node", [cliEntry, ...args]);
}

/** a complete third-party plugin — 24 lines, exercises the <50 LOC DX gate */
const THIRD_PARTY_PLUGIN = `export default {
  name: "file-counter",
  apiVersion: "^0.3.0",
  capabilities: ["readGraph", "writeOutput"],
  outputs: [{ schemaId: "file-counter/v1" }],
  async generate(graph) {
    let files = 0;
    for await (const node of graph.findNodes({ label: "File" })) files++;
    return {
      pluginName: "file-counter",
      schemaId: "file-counter/v1",
      schemaVersion: "1.0.0",
      deterministic: true,
      artifacts: [{ path: "count.txt", content: \`files: \${files}\\n\` }],
    };
  },
};
`;

describe("rie plugins (e2e)", () => {
  test("list shows first-party plugins with capabilities and schemas", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      const { stdout } = await rie(["plugins", "list", "-C", fixture.root, "--json"]);
      const rows = JSON.parse(stdout);
      const names = rows.map((r: { name: string }) => r.name);
      expect(names).toContain("report");
      expect(names).toContain("ai-context");
      expect(rows.find((r: { name: string }) => r.name === "ai-context").capabilities).toContain(
        "readFiles",
      );
    } finally {
      await fixture.cleanup();
    }
  });

  test("a <50 LOC third-party extension is discovered from config and runs through the host", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      await writeFile(join(fixture.root, "count-plugin.mjs"), THIRD_PARTY_PLUGIN, "utf8");
      await writeFile(
        join(fixture.root, "rie.config.json"),
        `${JSON.stringify({ extensions: ["./count-plugin.mjs"] }, null, 2)}\n`,
        "utf8",
      );

      const { stdout: list } = await rie(["plugins", "list", "-C", fixture.root, "--json"]);
      const row = JSON.parse(list).find((r: { name: string }) => r.name === "file-counter");
      expect(row).toBeDefined();
      expect(row.source).toBe("extension");

      const { stdout } = await rie(["plugins", "run", "file-counter", "-C", fixture.root]);
      // 17 fixture files + the plugin file + rie.config.json = 19
      expect(stdout).toBe("files: 19\n");
    } finally {
      await fixture.cleanup();
    }
  });

  test("broken extensions are RIE3005 diagnostics, not crashes; unknown run is a usage error", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      await writeFile(
        join(fixture.root, "rie.config.json"),
        `${JSON.stringify({ extensions: ["./nope.mjs"] })}\n`,
        "utf8",
      );
      const { stderr } = await rie(["plugins", "list", "-C", fixture.root]);
      expect(stderr).toContain("RIE3005");
      await expect(rie(["plugins", "run", "ghost", "-C", fixture.root])).rejects.toMatchObject({
        code: 2,
      });
    } finally {
      await fixture.cleanup();
    }
  });
});
