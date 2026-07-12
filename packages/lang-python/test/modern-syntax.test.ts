/**
 * Grammar coverage probes (dogfooding 2026-07-11, Issue 5 triage) — Python
 * mirror: modern constructs must parse without ERROR nodes under the pinned
 * tree-sitter-python grammar.
 */
import { describe, expect, test } from "vitest";
import { pythonLanguage } from "../src/index.js";

function probe(source: string, path = "pkg/mod.py") {
  const facts = pythonLanguage.createAnalyzer().extractFacts(source, path);
  return { status: facts.parseStatus, diagnostics: facts.diagnostics };
}

describe("modern Python syntax parses cleanly", () => {
  test.each<[string, string]>([
    [
      "match/case with class patterns and guards",
      [
        "def where(p):",
        "    match p:",
        "        case Point(x=0, y=0):",
        '            return "origin"',
        "        case Point(x=x) if x > 0:",
        '            return "right"',
        "        case [Point(), *rest]:",
        "            return rest",
        '        case {"k": v}:',
        "            return v",
        "        case _:",
        "            return None",
        "",
      ].join("\n"),
    ],
    [
      "PEP 695 type aliases and generics",
      [
        "type Alias[T] = list[T]",
        "",
        "def first[T](xs: list[T]) -> T:",
        "    return xs[0]",
        "",
        "class Box[T]:",
        "    pass",
        "",
      ].join("\n"),
    ],
    [
      "PEP 701 f-strings with nested same quotes",
      ["def g(d):", '    return f"{d["key"]}"', ""].join("\n"),
    ],
    [
      "except* exception groups",
      [
        "def h():",
        "    try:",
        "        pass",
        "    except* ValueError as e:",
        "        pass",
        "",
      ].join("\n"),
    ],
    [
      "walrus in comprehensions",
      ["def dbl(xs):", "    return [y for x in xs if (y := x * 2) > 2]", ""].join("\n"),
    ],
    ["positional-only parameters", ["def k(a, b, /, c):", "    return a + b + c", ""].join("\n")],
  ])("%s", (_name, source) => {
    const { status, diagnostics } = probe(source);
    expect(status).toBe("ok");
    expect(diagnostics).toEqual([]);
  });
});
