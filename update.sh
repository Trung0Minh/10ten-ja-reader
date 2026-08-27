#!/bin/bash
set -e

echo "==> Fetch upstream"
git fetch upstream

echo "==> Rebase onto upstream/main"
git rebase upstream/main

echo "==> Install dependencies"
pnpm install

echo "==> Build chrome"
pnpm run build:chrome

echo "All done!"
