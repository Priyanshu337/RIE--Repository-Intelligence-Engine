# @priyanshu-dev0104/rie-lang-python

Python language adapter (docs/06-Pipeline/, ADR-006) — the second grammar
family, proving the language-agnostic core (P5): the same `LanguageAnalyzer`
contract with zero core changes. Extracts functions/classes/methods with
python visibility conventions (leading underscore = private/unexported),
relative imports mapped to `./`-style specifiers, calls with `self.`
receivers normalized onto the shared `this.` callee contract, and class
bases as EXTENDS heritage. References extraction is a recorded follow-up.

Depends only on `@priyanshu-dev0104/rie-contracts` (plus tree-sitter-python); composed at the
edge (`apps/cli`).
