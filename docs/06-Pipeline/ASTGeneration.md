# Stage ⑤ — AST Normalization

**Input:** `ParseTree` (language-specific CST). **Output:** `NormalizedAST` per file. **Purpose:** convert each language's concrete syntax tree into a **language-neutral** abstract representation the semantic stage can consume uniformly.

## Why normalize

Tree-sitter yields a **concrete** syntax tree (CST) whose node types are grammar-specific (`function_declaration` in one grammar, `method_definition` in another, different shapes per language). Downstream stages should not branch on grammar node types everywhere — that would violate the language-agnostic core (Principle P5). Normalization is the adapter layer that maps grammar specifics into a small, shared vocabulary of AST node kinds.

```mermaid
flowchart LR
    cst["CST (grammar-specific)<br/>function_declaration, arrow_function,..."] --> norm[Normalizer<br/>per language adapter]
    norm --> ast["Normalized AST (neutral)<br/>Declaration, Reference, Import, Scope,..."]
```

## The normalized vocabulary

A deliberately small set of neutral node kinds — enough to extract structure, not a full universal AST:

```ts
type AstKind =
  | "Module" | "Scope"
  | "Declaration"    // + declKind: function|class|interface|variable|type|enum|field|...
  | "Import" | "Export"
  | "Reference"      // a name use
  | "Call"           // a call expression
  | "TypeRef"        // a type position use
  | "Comment"        // incl. doc comments
  | "Other";         // unmapped, preserved with original type for debugging

interface AstNode {
  kind: AstKind;
  declKind?: SymbolKind;             // when kind === "Declaration"
  name?: string;
  span: Span;                        // 1-based
  children: AstNode[];
  lang: string;
  raw?: string;                      // original grammar node type (diagnostics)
  props?: Record<string, unknown>;  // language-specific extras
}
```

This is intentionally **not** a universal AST (an unattainable, brittle goal). It captures exactly what the graph needs: declarations, references, imports/exports, calls, type references, scopes, and docs.

## Who owns normalization

Each **language adapter** (`@rie/lang-*`) provides the CST→AST mapping for its language. This is the right place: normalization *is* language-specific knowledge, encapsulated per language, behind a uniform output. The core orchestrates; it does not know grammar node types.

```ts
interface Normalizer {
  languageId: string;
  normalize(tree: ParseTree, source: Uint8Array): NormalizedAST;
}
```

Tree-sitter **queries** (S-expression patterns, `.scm` files) are the practical implementation tool: each adapter ships queries that match declarations, imports, calls, etc., and maps captures to `AstNode`s. This keeps mappings declarative and maintainable.

## Scopes

Normalization establishes a **scope tree** (module → class → function → block). Scopes are essential for the next stage's name resolution (which declaration a reference binds to). Each `Declaration` and `Reference` records its enclosing scope.

## Doc comments

Leading comments attached to declarations are captured (`kind: "Comment"`, linked to the declaration) so the graph's `Symbol.docComment` and the docs plugin have real content. Attachment rules (immediately-preceding, JSDoc/docstring conventions) are language-adapter concerns.

## Determinism

- Pure function of `(ParseTree, source, adapter version)`; cached by content hash + adapter version.
- Child ordering follows source order; spans are exact — reproducible across runs and runtimes.
- The adapter version participates in the cache key (a mapping change invalidates cached ASTs).

## Fail-soft (P8)

- CST `ERROR`/`MISSING` regions normalize to best-effort `Other` nodes or are skipped; extraction proceeds around them.
- Unmapped constructs become `Other` (preserving `raw`) rather than being dropped silently — visible in diagnostics, never fabricated into something they aren't.

## What this stage does *not* do

- It does **not** resolve references (that's stage ⑥, cross-scope/cross-file).
- It does **not** write to the graph (that's stage ⑧).
- It does **not** infer types beyond what's syntactically present (no type-checking; Principle: good-enough structural semantics, `04-Domain/DomainModel.md`).

## Example (illustrative)

TypeScript CST fragment → normalized:

```
function_declaration "login"        →  Declaration{ declKind: "function", name: "login", scope: module }
  call_expression "hashPassword"    →    Call{ name: "hashPassword" }
import_statement "./auth"           →  Import{ specifier: "./auth", importKind: "named", names: ["login"] }
```

## Reviewer checklist

1. The neutral AST vocabulary is small and language-independent.
2. CST→AST mapping lives in language adapters (via Tree-sitter queries), not core.
3. A scope tree is produced for resolution.
4. Unmapped constructs are preserved as `Other`, not dropped.
5. Adapter version is in the cache key.

**Next stage:** `SemanticAnalysis.md`.
