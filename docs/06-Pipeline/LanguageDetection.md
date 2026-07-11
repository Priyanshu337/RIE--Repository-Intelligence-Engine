# Stage ③ — Language Detection

**Input:** `ClassifiedFileSet` (source files). **Output:** `LanguageAssignment` (`path → { language, grammarId, confidence }`). **Purpose:** map each source file to a language and the Tree-sitter grammar that will parse it.

## Why a dedicated stage

A language-agnostic engine (Principle P5) needs a clean seam where "which language?" is decided *once*, feeding a uniform parser interface. Detection is also where the **grammar registry** is consulted — the extensibility point for adding languages.

## The grammar registry

Languages are **registered**, not hard-coded. Each `@rie/lang-*` package contributes a `Language` descriptor:

```ts
interface LanguageDescriptor {
  id: string;                       // "typescript"
  grammarId: string;               // tree-sitter grammar identifier
  extensions: string[];            // [".ts", ".mts", ".cts"]
  filenames?: string[];            // ["Makefile"] for extension-less langs
  shebangs?: RegExp[];             // #!/usr/bin/env node → js/ts
  detect?(sample: DetectSample): number | undefined; // custom confidence [0..1]
  loadGrammar(): Promise<Grammar>; // lazy
  createAnalyzer(): SemanticAnalyzer; // stage ⑥ adapter
}
```

The registry is populated at the composition root (`03-Architecture/ModuleBoundaries.md`); the core just asks "what language is this file?"

## Detection signals (precedence high→low)

```mermaid
flowchart TB
    file[Source file] --> cfg{config override?}
    cfg -->|yes| done[assign language]
    cfg -->|no| name{special filename?<br/>Makefile, Dockerfile}
    name -->|match| done
    name -->|no| ext{extension → language}
    ext -->|unique| done
    ext -->|ambiguous e.g. .h| content[content/shebang heuristic]
    ext -->|none| shebang{shebang?}
    shebang -->|match| done
    shebang -->|no| unknown[language = unknown → skip parse]
    content --> done
```

1. **Config override** — explicit `path → language` mapping wins (`08-CLI/Configuration.md`).
2. **Special filenames** — `Dockerfile`, `Makefile`, `CMakeLists.txt`.
3. **Extension** — the primary signal via the registry's `extensions` map.
4. **Ambiguity resolution** — for shared extensions (e.g. `.h` C/C++/Obj-C, `.m` Objective-C/MATLAB), use a content heuristic and/or the descriptor's `detect()`.
5. **Shebang** — for extension-less scripts.
6. **Fallback** — `unknown`; file is not parsed as source (recorded, not fatal — P8).

## Confidence

Each assignment carries a `confidence ∈ [0,1]`. Unambiguous extension matches are `1.0`; heuristic resolutions are lower and can be surfaced as Diagnostics when very low. Confidence is deterministic (same input → same score).

## Determinism & performance

- Detection reads at most a small content sample (for shebang/heuristics), never the whole file.
- Pure function of `(path, sample, registry)` — cached by content hash.
- Grammar loading is **lazy**: a grammar is loaded once per language actually present, not per file (`ParserArchitecture.md`).

## Supported-language strategy

Breadth is earned, not faked (an anti-metric in `00-Overview/SuccessMetrics.md`). V1 ships a **focused, high-accuracy** set (e.g. TypeScript/JavaScript first, given the ecosystem and the V4 target), each with a real semantic adapter — not dozens of parse-only languages. Adding a language = publishing a `@rie/lang-*` package; the core is untouched.

| Tier | Meaning |
|---|---|
| **Full** | Parse + semantic analysis (symbols, refs, imports) — first-class. |
| **Parse-only** | Tree produced, limited semantics — partial graph, clearly marked. |
| **Detected-only** | Recognized but no grammar yet — counted, not parsed. |

## Configuration surface

```jsonc
{
  "languages": {
    "overrides": { "src/legacy/*.h": "cpp" },
    "enable": ["typescript", "javascript", "python"],
    "disable": []
  }
}
```

## Edge cases

| Case | Behavior |
|---|---|
| Shared extension (`.h`) | Heuristic + `detect()`; Diagnostic if confidence low. |
| Polyglot file (e.g. `.vue`, `.svelte`, `.astro`) | Handled by a language descriptor that produces sub-trees per embedded language (adapter concern). |
| Unknown extension, code-like content | `unknown` unless config maps it; never guessed into a wrong grammar. |
| Language enabled but grammar fails to load | Diagnostic; file becomes detected-only; run continues. |

## Reviewer checklist

1. Languages come from the registry; no `switch(language)` in core.
2. Ambiguous extensions resolved deterministically with confidence.
3. Grammars load lazily, once per present language.
4. Unknown/unsupported never aborts the run.

**Next stage:** `ParserArchitecture.md`.
