#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
server_bin="${SPACETIMEDB_STANDALONE:-spacetimedb-standalone}"
wasm="server/target/wasm32-unknown-unknown/release/pentacles_server.wasm"

dotnet build tests/unity-client/UnityClientCheck.csproj --configuration Release
cargo build --locked --manifest-path server/Cargo.toml --target wasm32-unknown-unknown --release

check_dir="$(mktemp -d)"
server_pid=""
cleanup() {
    if [[ -n "$server_pid" ]]; then
        kill "$server_pid" 2>/dev/null || true
        wait "$server_pid" 2>/dev/null || true
    fi
    rm -rf "$check_dir"
}
trap cleanup EXIT
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:prime256v1 -out "$check_dir/private.pem"
openssl pkey -in "$check_dir/private.pem" -pubout -out "$check_dir/public.pem" 2>/dev/null
port="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()')"
"$server_bin" start --data-dir "$check_dir" --in-memory --listen-addr "127.0.0.1:$port" --non-interactive \
    --jwt-priv-key-path "$check_dir/private.pem" --jwt-pub-key-path "$check_dir/public.pem" >"$check_dir/server.log" 2>&1 &
server_pid=$!
# Match our ephemeral public key before publishing, even if another process raced for this port.
for i in {1..60}; do
    if ! kill -0 "$server_pid" 2>/dev/null; then tail -20 "$check_dir/server.log" >&2; exit 1; fi
    key="$(curl -fsS --max-time 2 --noproxy '*' "http://127.0.0.1:$port/v1/identity/public-key" 2>/dev/null || true)"
    if [[ "$key" == "$(cat "$check_dir/public.pem")" ]]; then break; fi
    if [[ "$i" -eq 60 ]]; then echo "Timed out waiting for the disposable database" >&2; tail -20 "$check_dir/server.log" >&2; exit 1; fi
    sleep 1
done
dotnet run --project tests/unity-client/UnityClientCheck.csproj --configuration Release --no-build -- "$port" "$wasm"
