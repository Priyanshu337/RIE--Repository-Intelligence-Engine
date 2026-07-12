/**
 * Grammar coverage probes (dogfooding 2026-07-11, Issue 5 triage): modern
 * TS/TSX constructs must parse without ERROR nodes under the pinned
 * tree-sitter grammars. A failing row here is executable documentation of a
 * grammar gap and the trigger for evaluating a grammar bump (which flows
 * into factsKey/versionKey and may shift goldens — re-baseline deliberately).
 */
import { describe, expect, test } from "vitest";
import { typescriptLanguage } from "../src/index.js";

function probe(source: string, path = "src/mod.ts") {
  const facts = typescriptLanguage.createAnalyzer().extractFacts(source, path);
  return { status: facts.parseStatus, diagnostics: facts.diagnostics };
}

describe("modern TypeScript syntax parses cleanly", () => {
  test.each<[string, string]>([
    ["satisfies", 'const cfg = { url: "x" } satisfies { url: string };\nexport { cfg };\n'],
    ["accessor fields", "export class A {\n  accessor count = 0;\n}\n"],
    [
      "const type parameters",
      "export function first<const T extends readonly unknown[]>(a: T): T[0] {\n  return a[0];\n}\n",
    ],
    [
      "standard decorators",
      'function sealed(target: unknown, context?: unknown): void {}\nfunction log(level: string) {\n  return (target: unknown, context?: unknown): void => {};\n}\n@sealed\nexport class Widget {\n  @log("info")\n  render(): number {\n    return 1;\n  }\n}\n',
    ],
    [
      "using declarations",
      "declare function getRes(): { [Symbol.dispose](): void };\nexport function f(): void {\n  using r = getRes();\n}\n",
    ],
    [
      "await using declarations",
      "declare function getARes(): { [Symbol.asyncDispose](): Promise<void> };\nexport async function g(): Promise<void> {\n  await using r = getARes();\n}\n",
    ],
    [
      "import attributes",
      'import data from "./d.json" with { type: "json" };\nexport const use = data;\n',
    ],
    [
      "dynamic import with attributes",
      'export const p = import("./d.json", { with: { type: "json" } });\n',
    ],
    [
      "infer ... extends",
      "export type First<T> = T extends [infer F extends string, ...unknown[]] ? F : never;\n",
    ],
    [
      "static initialization blocks",
      "export class C {\n  static ready: boolean;\n  static {\n    C.ready = true;\n  }\n}\n",
    ],
    [
      "#private in expressions",
      "export class P {\n  #x = 1;\n  static has(o: unknown): boolean {\n    return #x in (o as P);\n  }\n}\n",
    ],
  ])("%s", (_name, source) => {
    const { status, diagnostics } = probe(source);
    expect(status).toBe("ok");
    expect(diagnostics).toEqual([]);
  });

  // KNOWN GAP (Issue 5): `export type * from "…"` (TS 5.0) hits an ERROR node
  // in tree-sitter-typescript 0.23.2 — the latest published grammar, so no
  // bump fixes it yet. Files using it parse "partial" (RIE1301) fail-soft;
  // barrel index.ts files are the typical real-world site. Flip this to a
  // plain test when an upstream grammar release parses it.
  test.fails("export type star — upstream grammar gap (tree-sitter-typescript ≤0.23.2)", () => {
    const { status } = probe('export type * from "./types";\n');
    expect(status).toBe("ok");
  });

  test.each<[string, string]>([
    ["generic arrow with trailing comma", "export const id = <T,>(v: T) => v;\n"],
    [
      "satisfies inside a JSX attribute expression",
      "export const El = () => <div data-n={{ a: 1 } satisfies { a: number }} />;\n",
    ],
    [
      "conditional JSX with fragments",
      "export const View = (ok: boolean) => (ok ? <>\n  <span>yes</span>\n</> : null);\n",
    ],
  ])("tsx: %s", (_name, source) => {
    const { status, diagnostics } = probe(source, "src/mod.tsx");
    expect(status).toBe("ok");
    expect(diagnostics).toEqual([]);
  });
});
