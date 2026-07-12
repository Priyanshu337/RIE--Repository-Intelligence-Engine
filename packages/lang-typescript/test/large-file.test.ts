/**
 * Large-file parsing (dogfooding 2026-07-11, Issue 1): node tree-sitter's
 * native read buffer holds 32,768 UTF-16 units and truncates each read at
 * 32,767, so whole-string parses beyond that throw or silently truncate.
 * These tests pin clean parses across that boundary and the chunk helper's
 * invariants (bounded chunks, exact reassembly, surrogate-pair safety).
 */
import type { FileFacts } from "@priyanshu-dev0104/rie-contracts";
import { describe, expect, test } from "vitest";
import { typescriptLanguage } from "../src/index.js";
import { chunkedParseInput, PARSE_CHUNK_SIZE } from "../src/parse-input.js";

function extract(source: string, path = "src/big.ts"): FileFacts {
  return typescriptLanguage.createAnalyzer().extractFacts(source, path);
}

/** deterministic source of EXACTLY `length` UTF-16 units, ending in a sentinel function */
function makeSource(length: number, eol = "\n"): string {
  const unit = (i: number) => `export function fn${i}(): number {${eol}  return ${i};${eol}}${eol}`;
  const tail = `export function sentinel(): number {${eol}  return 1;${eol}}${eol}`;
  let body = "";
  for (let i = 0; body.length + unit(i).length + tail.length <= length; i++) body += unit(i);
  // leading whitespace before the sentinel line pads to the exact length
  const pad = " ".repeat(length - body.length - tail.length);
  return body + pad + tail;
}

describe("typescript analyzer on large files", () => {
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

  test("CRLF line endings across chunk boundaries", () => {
    const source = makeSource(45_000, "\r\n");
    expect(source.length).toBe(45_000);
    const facts = extract(source);
    expect(facts.parseStatus).toBe("ok");
    expect(facts.symbols.some((s) => s.qualifiedName === "sentinel")).toBe(true);
  });

  test("surrogate pair engineered onto the chunk boundary", () => {
    const prefix = 'const s = "';
    const head = `${prefix}${"x".repeat(PARSE_CHUNK_SIZE - 1 - prefix.length)}${"🙂".repeat(50)}";\n`;
    // the first emoji's high surrogate sits exactly at index PARSE_CHUNK_SIZE - 1
    expect(head.charCodeAt(PARSE_CHUNK_SIZE - 1)).toBeGreaterThanOrEqual(0xd800);
    expect(head.charCodeAt(PARSE_CHUNK_SIZE - 1)).toBeLessThanOrEqual(0xdbff);
    const source = head + makeSource(40_000);
    const facts = extract(source);
    expect(facts.parseStatus).toBe("ok");
    expect(facts.diagnostics).toEqual([]);
    expect(facts.symbols.some((s) => s.qualifiedName === "sentinel")).toBe(true);
  });

  test("large .tsx exercises the tsx grammar branch", () => {
    const unit = (i: number) => `export function C${i}() {\n  return <div id="c${i}" />;\n}\n`;
    let body = "";
    for (let i = 0; body.length < 40_000; i++) body += unit(i);
    body += "export function Sentinel() {\n  return <div />;\n}\n";
    const facts = extract(body, "src/big.tsx");
    expect(facts.parseStatus).toBe("ok");
    expect(facts.diagnostics).toEqual([]);
    expect(facts.symbols.some((s) => s.qualifiedName === "Sentinel")).toBe(true);
  });
});

describe("chunkedParseInput", () => {
  test("chunks never exceed PARSE_CHUNK_SIZE and end-of-text yields empty", () => {
    const text = "a".repeat(100_000);
    const read = chunkedParseInput(text);
    expect(read(0).length).toBeLessThanOrEqual(PARSE_CHUNK_SIZE);
    expect(read(100_000)).toBe("");
    expect(read(200_000)).toBe("");
  });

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
    const read = chunkedParseInput(text);
    const first = read(0);
    expect(first.length).toBe(PARSE_CHUNK_SIZE - 1);
    expect(first.endsWith("a")).toBe(true);
    const second = read(first.length);
    expect(second.codePointAt(0)).toBe("🙂".codePointAt(0));
  });

  test("degenerate inputs never stall: lone high surrogate is still returned", () => {
    expect(chunkedParseInput("\ud83d")(0)).toBe("\ud83d");
    const pathological = `a${"\ud83d".repeat(PARSE_CHUNK_SIZE)}`;
    const chunk = chunkedParseInput(pathological)(0);
    expect(chunk.length).toBeGreaterThan(0);
  });
});
