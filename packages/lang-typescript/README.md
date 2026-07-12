# @priyanshu-dev0104/rie-lang-typescript

TypeScript + JavaScript language adapters (docs/06-Pipeline/, ADR-006): tree-sitter
grammars (`typescript`/`tsx`/`javascript`, version-pinned in each descriptor) behind
the `LanguageAnalyzer` contract — the core never sees tree-sitter. Extracts per-file
facts: symbols (functions, classes + members, interfaces, type aliases, enums,
variables, overload disambiguators), imports (default/named/namespace/side-effect/
type-only/dynamic), and re-exports. Fail-soft: syntax errors yield a partial parse +
`RIE1301`, never a throw.

Depends only on `@priyanshu-dev0104/rie-contracts` (plus the grammar packages); composed at the edge
(`apps/cli`).
