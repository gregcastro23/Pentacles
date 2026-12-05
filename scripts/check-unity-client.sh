#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
server_bin="${SPACETIMEDB_STANDALONE:-spacetimedb-standalone}"
wasm="server/target/wasm32-unknown-unknown/release/pentacles_server.wasm"

dotnet build tests/unity-client/UnityClientCheck.csproj --configuration Release
cargo build --locked --manifest-path server/Cargo.toml --target wasm32-unknown-unknown --release

check_dir="$(mktemp -d)"
"$server_bin" start --data-dir "$check_dir" --in-memory --listen-addr 127.0.0.1:0 --non-interactive >"$check_dir/server.log" 2>&1 &
server_pid=$!
cleanup() {
    kill "$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
    rm -rf "$check_dir"
}
trap cleanup EXIT
# The server reports the actual ephemeral port after binding its listener.
for i in {1..60}; do
    if ! kill -0 "$server_pid" 2>/dev/null; then cat "$check_dir/server.log" >&2; exit 1; fi
    port="$(sed -nE 's/.*Starting SpacetimeDB listening on 127\.0\.0\.1:([0-9]+).*/\1/p' "$check_dir/server.log" | head -1)"
    if [[ -n "$port" ]]; then break; fi
    if [[ "$i" -eq 60 ]]; then echo "Timed out waiting for the disposable database" >&2; tail -20 "$check_dir/server.log" >&2; exit 1; fi
    sleep 1
done
dotnet run --project tests/unity-client/UnityClientCheck.csproj --configuration Release --no-build -- "$port" "$wasm"
