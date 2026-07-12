/**
 * Second-language-family integration (P5): the Python adapter flows through
 * the identical pipeline — discovery, linking, semantics — with zero core
 * changes.
 */

import { pythonLanguage } from "@priyanshu-dev0104/rie-lang-python";
import { defaultLanguages } from "@priyanshu-dev0104/rie-lang-typescript";
import { loadFixture } from "@priyanshu-dev0104/rie-testkit";
import { describe, expect, test } from "vitest";
import { runScan } from "../src/index.js";

describe("runScan on py-small (Python integration)", () => {
  test("builds modules, symbols, imports, calls and heritage across .py files", async () => {
    const fixture = await loadFixture("py-small");
    try {
      const { graph, report } = await runScan({
        path: fixture.root,
        languages: [...defaultLanguages, pythonLanguage],
      });

      expect(report.ok).toBe(true);
      expect(report.files.parsed).toBe(2);

      const edge = (type: string, src: string, dst: string) =>
        graph.edges.find((e) => e.type === type && e.src === src && e.dst === dst);

      // relative python import resolves module→module
      expect(edge("IMPORTS", "mod:pkg/tool.py", "mod:pkg/helper.py")?.props).toMatchObject({
        specifier: "./helper",
        resolved: true,
      });

      // cross-file inheritance
      expect(
        edge("EXTENDS", "sym:pkg/tool.py#Formatter:class", "sym:pkg/helper.py#BaseFormatter:class"),
      ).toBeDefined();

      // imported-binding call at full confidence
      expect(
        edge(
          "CALLS",
          "sym:pkg/tool.py#Formatter.render:method",
          "sym:pkg/helper.py#build_report:function",
        )?.props,
      ).toMatchObject({ resolved: true });

      // self.head() → unique inherited method via the this. fallback
      expect(
        edge(
          "CALLS",
          "sym:pkg/tool.py#Formatter.render:method",
          "sym:pkg/helper.py#BaseFormatter.head:method",
        )?.props?.confidence,
      ).toBeCloseTo(0.7);

      // same-module call inside helper.py
      expect(
        edge(
          "CALLS",
          "sym:pkg/helper.py#build_report:function",
          "sym:pkg/helper.py#format_row:function",
        ),
      ).toBeDefined();

      const repo = graph.nodes.find((n) => n.label === "Repository");
      expect(repo?.props?.languages).toEqual(["python"]);
    } finally {
      await fixture.cleanup();
    }
  });
});
