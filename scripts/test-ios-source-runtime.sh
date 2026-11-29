#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
temp=$(mktemp -d)
server=
cleanup() {
  if [[ -n "$server" ]]; then kill "$server" 2>/dev/null || true; fi
  rm -rf "$temp"
}
trap cleanup EXIT
xcrun clang -fobjc-arc -fblocks -Iios/QMusicNative ios/SourceRuntimeTests/main.m \
  ios/QMusicNative/{QMCrypto,QMUserApiHTTP,QMUserApiRuntime}.m \
  -framework Foundation -framework Security -framework JavaScriptCore -o "$temp/verify"
python3 -u - "$temp/port" <<'PY' &
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import sys
class Fixture(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"music":"https://example.invalid/fixture.wav"}')
server = HTTPServer(("127.0.0.1", 0), Fixture)
Path(sys.argv[1]).write_text(str(server.server_port))
server.serve_forever()
PY
server=$!
for i in {1..50}; do [[ -s "$temp/port" ]] && break; sleep 0.1; done
"$temp/verify" android/app/src/main/assets/script/user-api-preload.js "http://127.0.0.1:$(cat "$temp/port")/"
xcrun swiftc -parse-as-library ios/QMusicNative/QMCloudStorage.swift ios/SourceRuntimeTests/CloudInterop.swift -o "$temp/verify-cloud"
node scripts/verify-ios-cloud-interop.cjs "$temp" "$temp/verify-cloud"
