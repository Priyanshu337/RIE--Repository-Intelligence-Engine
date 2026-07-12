/**
 * Dogfooding Issue 1 acceptance (report §1): a >40KB source file must parse
 * (no RIE1302 "Invalid argument"), enter the graph as a module, and resolve
 * its importers' edges (no bogus RIE1401 cascade).
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultLanguages } from "@priyanshu-dev0104/rie-lang-typescript";
import { describe, expect, test } from "vitest";
import { runScan } from "../src/index.js";

function makeBigSource(minLength: number): string {
  let body = "";
  for (let i = 0; body.length < minLength; i++) {
    body += `export function fn${i}(): number {\n  return ${i};\n}\n`;
  }
  return `${body}export function sentinel(): number {\n  return 1;\n}\n`;
}

describe("large files enter the graph (integration)", () => {
  test(">40KB module parses, links, and exposes its tail symbol", async () => {
    const root = await mkdtemp(join(tmpdir(), "rie-large-file-"));
    try {
      await mkdir(join(root, "src"), { recursive: true });
      const big = makeBigSource(45_000);
      expect(big.length).toBeGreaterThan(40_000);
      await writeFile(join(root, "src", "big.ts"), big, "utf8");
      await writeFile(
        join(root, "src", "main.ts"),
        'import { sentinel } from "./big";\nexport const use = sentinel();\n',
        "utf8",
      );

      const { graph, report } = await runScan({ path: root, languages: defaultLanguages });

      expect(report.diagnostics.filter((d) => d.code === "RIE1302")).toEqual([]);
      expect(report.diagnostics.filter((d) => d.code === "RIE1401")).toEqual([]);
      const ids = graph.nodes.map((n) => n.id);
      expect(ids).toContain("mod:src/big.ts");
      expect(
        graph.edges.some(
          (e) => e.type === "IMPORTS" && e.src === "mod:src/main.ts" && e.dst === "mod:src/big.ts",
        ),
      ).toBe(true);
      // the sentinel sits at the very end — proves the tail wasn't silently dropped
      expect(ids.some((id) => id.startsWith("sym:src/big.ts#sentinel"))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
