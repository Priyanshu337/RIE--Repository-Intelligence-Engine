/**
 * Python adapter (P5 validation: a second language family through the same
 * LanguageDescriptor contract, zero core changes).
 */
import type { FileFacts } from "@priyanshu-dev0104/rie-contracts";
import { describe, expect, test } from "vitest";
import { pythonLanguage } from "../src/index.js";

function extract(source: string, path = "pkg/mod.py"): FileFacts {
  return pythonLanguage.createAnalyzer().extractFacts(source, path);
}

describe("python analyzer", () => {
  test("extracts functions, classes, methods and module variables with python visibility", () => {
    const facts = extract(
      [
        "def build_report(data):",
        "    return data",
        "",
        "def _internal():",
        "    pass",
        "",
        "class Formatter:",
        "    def render(self):",
        "        return 1",
        "    def _prep(self):",
        "        pass",
        "",
        'VERSION = "1.0"',
      ].join("\n"),
    );

    const byQname = new Map(facts.symbols.map((s) => [s.qualifiedName, s]));
    expect(byQname.get("build_report")?.kind).toBe("function");
    expect(byQname.get("build_report")?.exported).toBe(true);
    expect(byQname.get("_internal")?.exported).toBe(false);
    expect(byQname.get("Formatter")?.kind).toBe("class");
    expect(byQname.get("Formatter.render")?.kind).toBe("method");
    expect(byQname.get("Formatter.render")?.memberOf).toBe("Formatter");
    expect(byQname.get("Formatter._prep")?.visibility).toBe("private");
    expect(byQname.get("VERSION")?.kind).toBe("constant");
    expect(facts.languageId).toBe("python");
  });

  test("maps relative imports to ./-style specifiers with bindings", () => {
    const facts = extract(
      [
        "import os",
        "from .helper import build_report, Formatter as F",
        "from ..util import shared",
      ].join("\n"),
    );

    const bySpec = new Map(facts.imports.map((i) => [i.specifier, i]));
    expect(bySpec.get("os")?.bindings).toEqual([{ local: "os", imported: "os" }]);
    expect(bySpec.get("./helper")?.bindings).toEqual([
      { local: "build_report", imported: "build_report" },
      { local: "F", imported: "Formatter" },
    ]);
    expect(bySpec.get("../util")?.bindings).toEqual([{ local: "shared", imported: "shared" }]);
  });

  test("collects calls with self.-receivers normalized to the this. contract", () => {
    const facts = extract(
      [
        "class Report:",
        "    def render(self):",
        "        self.prepare()",
        "        return build_report(self)",
        "",
        "def top():",
        "    helper()",
      ].join("\n"),
    );

    const byCallee = new Map(facts.calls.map((c) => [c.callee, c]));
    expect(byCallee.get("this.prepare")?.caller).toBe("Report.render");
    expect(byCallee.get("build_report")?.caller).toBe("Report.render");
    expect(byCallee.get("helper")?.caller).toBe("top");
  });

  test("class bases become extends heritage", () => {
    const facts = extract(["class Formatter(BaseFormatter, Mixin):", "    pass"].join("\n"));
    expect(facts.heritage).toEqual([
      expect.objectContaining({ symbol: "Formatter", clause: "extends", target: "BaseFormatter" }),
      expect.objectContaining({ symbol: "Formatter", clause: "extends", target: "Mixin" }),
    ]);
  });

  test("syntax errors degrade to a partial parse, never a throw", () => {
    const facts = extract(["def ok():", "    return 1", "", "def broken(:"].join("\n"));
    expect(facts.parseStatus).toBe("partial");
    expect(facts.symbols.some((s) => s.qualifiedName === "ok")).toBe(true);
    expect(facts.diagnostics.some((d) => d.code === "RIE1301")).toBe(true);
  });
});
