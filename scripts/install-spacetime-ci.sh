#!/usr/bin/env bash
# GitHub-hosted Ubuntu x86_64 jobs use the same CLI and schema extractor.
set -euo pipefail

install_dir="$(mktemp -d "$RUNNER_TEMP/spacetime.XXXXXX")"
cd "$install_dir"
curl --fail --silent --show-error --location --retry 3 --output spacetime.tgz \
    https://github.com/clockworklabs/SpacetimeDB/releases/download/v2.10.0/spacetime-x86_64-unknown-linux-gnu.tar.gz
echo '2188099ab1dde4a9a0ca88334fb10440eb9509bdcae93b4ef1147c7a66c8e702  spacetime.tgz' | sha256sum -c -
tar -xzf spacetime.tgz

test -x spacetimedb-cli
test -x spacetimedb-standalone
ln -s spacetimedb-cli spacetime
echo "$install_dir" >> "$GITHUB_PATH"
echo "SPACETIMEDB_STANDALONE=$install_dir/spacetimedb-standalone" >> "$GITHUB_ENV"
