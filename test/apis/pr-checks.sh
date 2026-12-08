#!/usr/bin/env bash
set -euo pipefail

# Diff GitHub's test merge against its first parent, including deleted paths.
base=$1
head=$2
shared=(
  .github/workflows/api-release.yml
  test/apis/pr-checks.sh test/apis/vitest.config.ts test/apis/test/helpers
  package.json test/apis/package.json tools/apis/package.json
  pnpm-lock.yaml pnpm-workspace.yaml patches .npmrc .pnpmfile.cjs
)
migration_changes=$(git diff --name-only --no-renames "$base" "$head" -- \
  "${shared[@]}" packages/db/drizzle packages/db/package.json 'packages/db/src/migr*' \
  tools/apis/src/migrations.ts test/apis/test/migrations.test.ts)
runner_changes=$(git diff --name-only --no-renames "$base" "$head" -- \
  "${shared[@]}" tools/apis/src apis/live tools/iiif-server tools/seed \
  test/apis/test/node.test.ts ports.json)

lanes=(static 1/2 2/2)
if [[ -n "$migration_changes" ]]; then
  lanes+=(migrations)
fi
if [[ -n "$runner_changes" ]]; then
  lanes+=(node)
fi

json=$(jq -cn --args '$ARGS.positional' "${lanes[@]}")
echo "lanes=$json"
