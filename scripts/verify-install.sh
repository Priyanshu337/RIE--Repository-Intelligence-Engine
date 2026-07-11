#!/usr/bin/env bash
# End-to-end install verification (docs/09-Implementation/DevelopmentPlan.md, Phase 0;
# docs/13-Operations/CICD.md): packs @rie/contracts, @rie/core, and @rie/cli exactly as
# they'd ship, installs them with plain `npm install` (not pnpm) into a throwaway
# project — so workspace symlinks can't paper over a packaging mistake — and runs the
# built `rie` binary. This is the "installs and runs" gate; it's tested, not assumed.
set -euo pipefail

root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work_dir="$(mktemp -d)"
trap 'rm -rf "$work_dir"' EXIT

echo "==> Building workspace"
pnpm --dir "$root_dir" build

echo "==> Packing the runtime packages into $work_dir/tarballs"
mkdir -p "$work_dir/tarballs"
for pkg in contracts core graph-store-sqlite lang-typescript lang-python plugin-host plugin-ai-context plugin-report; do
  pnpm --dir "$root_dir" --filter "@rie/$pkg" pack --pack-destination "$work_dir/tarballs" >/dev/null
done
pnpm --dir "$root_dir" --filter "@rie/cli" pack --pack-destination "$work_dir/tarballs" >/dev/null

contracts_tgz="$(ls "$work_dir"/tarballs/rie-contracts-*.tgz)"
core_tgz="$(ls "$work_dir"/tarballs/rie-core-*.tgz)"
store_tgz="$(ls "$work_dir"/tarballs/rie-graph-store-sqlite-*.tgz)"
lang_tgz="$(ls "$work_dir"/tarballs/rie-lang-typescript-*.tgz)"
py_tgz="$(ls "$work_dir"/tarballs/rie-lang-python-*.tgz)"
host_tgz="$(ls "$work_dir"/tarballs/rie-plugin-host-*.tgz)"
aictx_tgz="$(ls "$work_dir"/tarballs/rie-plugin-ai-context-*.tgz)"
report_tgz="$(ls "$work_dir"/tarballs/rie-plugin-report-*.tgz)"
cli_tgz="$(ls "$work_dir"/tarballs/rie-cli-*.tgz)"

echo "==> Installing the packed tarballs with plain npm (no workspace symlinks)"
project_dir="$work_dir/project"
mkdir -p "$project_dir"
cat > "$project_dir/package.json" <<EOF
{
  "name": "rie-install-verification",
  "private": true,
  "dependencies": {
    "@rie/contracts": "file:$contracts_tgz",
    "@rie/core": "file:$core_tgz",
    "@rie/graph-store-sqlite": "file:$store_tgz",
    "@rie/lang-typescript": "file:$lang_tgz",
    "@rie/lang-python": "file:$py_tgz",
    "@rie/plugin-host": "file:$host_tgz",
    "@rie/plugin-ai-context": "file:$aictx_tgz",
    "@rie/plugin-report": "file:$report_tgz",
    "@rie/cli": "file:$cli_tgz"
  }
}
EOF
(cd "$project_dir" && npm install --no-audit --no-fund --silent)

echo "==> npx rie --help"
(cd "$project_dir" && npx --yes --no-install rie --help)

echo "==> npx rie --version"
(cd "$project_dir" && npx --yes --no-install rie --version)

echo "==> npx rie scan (ts-small fixture copy) --json"
fixture_dir="$work_dir/fixture"
cp -R "$root_dir/fixtures/ts-small" "$fixture_dir"
(cd "$project_dir" && npx --yes --no-install rie scan "$fixture_dir" --json)

echo "==> npx rie graph stats"
(cd "$project_dir" && npx --yes --no-install rie graph stats "$fixture_dir")

echo "==> Install verification passed"
