/**
 * Large-file parsing (dogfooding 2026-07-11, Issue 1) — Python mirror of the
 * lang-typescript suite: node tree-sitter's native read buffer truncates each
 * read at 32,767 UTF-16 units, so big sources must be fed as bounded chunks.
 */
import type { FileFacts } from "@priyanshu-dev0104/rie-contracts";
import { describe, expect, test } from "vitest";
import { pythonLanguage } from "../src/index.js";
import { chunkedParseInput, PARSE_CHUNK_SIZE } from "../src/parse-input.js";

function extract(source: string, path = "pkg/big.py"): FileFacts {
  return pythonLanguage.createAnalyzer().extractFacts(source, path);
}

/** deterministic source of EXACTLY `length` UTF-16 units, ending in a sentinel def */
function makeSource(length: number): string {
  const unit = (i: number) => `def fn_${i}():\n    return ${i}\n`;
  const tail = "def sentinel():\n    return 1\n";
  let body = "";
  for (let i = 0; body.length + unit(i).length + tail.length + 2 <= length; i++) body += unit(i);
  const padLength = length - body.length - tail.length;
  // indentation-sensitive language: pad with a comment line (or bare newline), never spaces
  const pad = padLength === 0 ? "" : padLength === 1 ? "\n" : `#${"x".repeat(padLength - 2)}\n`;
  return body + pad + tail;
}

describe("python analyzer on large files", () => {
  test.each([
    32_766, 32_767, 32_768, 40_000, 70_000,
  ])("parses a %i-unit source cleanly", (length) => {
    const source = makeSource(length);
    expect(source.length).toBe(length);
    const facts = extract(source);
    expect(facts.parseStatus).toBe("ok");
    expect(facts.diagnostics).toEqual([]);
    expect(facts.symbols.some((s) => s.qualifiedName === "sentinel")).toBe(true);
  });

  test("empty file parses ok with no symbols", () => {
    const facts = extract("");
    expect(facts.parseStatus).toBe("ok");
    expect(facts.symbols).toEqual([]);
    expect(facts.diagnostics).toEqual([]);
  });

  test("unicode-heavy docstring across the chunk boundary", () => {
    const prefix = 'DOC = """';
    const head = `${prefix}${"x".repeat(PARSE_CHUNK_SIZE - 1 - prefix.length)}${"🙂".repeat(50)}"""\n`;
    expect(head.charCodeAt(PARSE_CHUNK_SIZE - 1)).toBeGreaterThanOrEqual(0xd800);
    expect(head.charCodeAt(PARSE_CHUNK_SIZE - 1)).toBeLessThanOrEqual(0xdbff);
    const source = head + makeSource(40_000);
    const facts = extract(source);
    expect(facts.parseStatus).toBe("ok");
    expect(facts.diagnostics).toEqual([]);
    expect(facts.symbols.some((s) => s.qualifiedName === "sentinel")).toBe(true);
  });
});

describe("chunkedParseInput (python copy)", () => {
  test("reassembly is exact, including astral characters", () => {
    const text = "ab🙂".repeat(20_000);
    const read = chunkedParseInput(text);
    let out = "";
    let offset = 0;
    for (let chunk = read(offset); chunk !== ""; chunk = read(offset)) {
      expect(chunk.length).toBeLessThanOrEqual(PARSE_CHUNK_SIZE);
      out += chunk;
      offset += chunk.length;
    }
    expect(out).toBe(text);
  });

  test("a surrogate pair at the natural boundary shifts the cut by one", () => {
    const text = `${"a".repeat(PARSE_CHUNK_SIZE - 1)}🙂${"b".repeat(10)}`;
    const first = chunkedParseInput(text)(0);
    expect(first.length).toBe(PARSE_CHUNK_SIZE - 1);
    expect(first.endsWith("a")).toBe(true);
  });
});
