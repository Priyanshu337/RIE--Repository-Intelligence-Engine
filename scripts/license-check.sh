#!/usr/bin/env bash
# Dependency license audit (docs/02-Requirements/Constraints.md C-legal-1/C-legal-2):
# every dependency must be Apache-2.0-compatible. Our own private workspace
# packages are excluded — this checks what we depend on, not what we license
# ourselves as (already declared via each package.json's "license" field).
set -euo pipefail

ALLOWED_LICENSES="MIT;MIT OR Apache-2.0;Apache-2.0;ISC;BSD-2-Clause;BSD-3-Clause;0BSD;CC0-1.0;Unlicense;Python-2.0"
OWN_PACKAGES="repository-intelligence-engine@0.0.0;@priyanshu-dev0104/rie-contracts@0.0.0;@priyanshu-dev0104/rie-testkit@0.0.0;@priyanshu-dev0104/rie-core@0.0.0;@priyanshu-dev0104/rie-graph-store-sqlite@0.0.0;@priyanshu-dev0104/rie-lang-typescript@0.0.0;@priyanshu-dev0104/rie-lang-python@0.0.0;@priyanshu-dev0104/rie-plugin-host@0.0.0;@priyanshu-dev0104/rie-plugin-ai-context@0.0.0;@priyanshu-dev0104/rie-plugin-report@0.0.0;@priyanshu-dev0104/rie-cli@0.0.0"

# lightningcss (MPL-2.0) is a dev-only transitive of vitest→vite — build
# tooling that is never distributed with RIE's packages, so the shipped-code
# license constraint (C-legal-1) doesn't apply to it. Runtime deps stay gated.
npx --yes license-checker-rseidelsohn \
  --onlyAllow "$ALLOWED_LICENSES" \
  --excludePackages "$OWN_PACKAGES" \
  --excludePackagesStartingWith "lightningcss@"
