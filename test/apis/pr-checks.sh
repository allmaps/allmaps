#!/usr/bin/env bash
set -euo pipefail

# Diff GitHub's test merge against its first parent, including deleted paths.
suite=$1
base=$2
head=$3
shared=(
  .github/workflows/api-release.yml
  test/apis/pr-checks.sh test/apis/vitest.config.ts test/apis/test/helpers
  package.json test/apis/package.json tools/apis/package.json
  pnpm-lock.yaml pnpm-workspace.yaml patches .npmrc .pnpmfile.cjs
)
case "$suite" in
  migrations)
    paths=(packages/db/drizzle packages/db/package.json 'packages/db/src/migr*'
      tools/apis/src/migrations.ts 'test/apis/test/migrations*.test.ts')
    ;;
  node)
    paths=(tools/apis/src apis/live tools/iiif-server tools/seed
      test/apis/test/fixtures test/apis/test/node.test.ts ports.json)
    ;;
  *) exit 2 ;;
esac
changes=$(git diff --name-only --no-renames "$base" "$head" -- "${shared[@]}" "${paths[@]}")
if [[ -n "$changes" ]]; then
  echo 'enabled=true'
else
  echo 'enabled=false'
fi
