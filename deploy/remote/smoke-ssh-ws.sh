#!/usr/bin/env bash
# 生产冒烟：通过 Unix socket 完成 fnbox SSH WebSocket 升级并读取 ready/shell 输出。
set -u

SOCK="${1:-/vol1/@appcenter/fnbox/app.sock}"
HOST_ID="${2:-ssh-2d532aad47d8}"
BASE="http://localhost/app/fnbox"
JAR="$(mktemp)"
SESSION="$(mktemp)"
OUT="$(mktemp)"
trap 'rm -f "$JAR" "$SESSION" "$OUT"' EXIT

IDENTITY_HEADERS=(
  -H 'x-trim-userid: 1000'
  -H 'x-trim-username: seven'
  -H 'x-trim-isadmin: 1'
)

curl -sS --max-time 10 --unix-socket "$SOCK" "${IDENTITY_HEADERS[@]}" \
  -c "$JAR" -o "$SESSION" "$BASE/api/v1/session"

CSRF="$(python3 - "$SESSION" <<'PY'
import json, sys
print(json.load(open(sys.argv[1]))['data']['csrf'])
PY
)"
KEY="$(head -c 16 /dev/urandom | base64)"

curl -sS -i --max-time 6 --unix-socket "$SOCK" "${IDENTITY_HEADERS[@]}" \
  -b "$JAR" \
  -H 'Connection: Upgrade' \
  -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' \
  -H "Sec-WebSocket-Key: $KEY" \
  "$BASE/ws/ssh?hostId=$HOST_ID&csrf=$CSRF" \
  -o "$OUT" -w 'ws_http=%{http_code}\n' || true

python3 - "$OUT" <<'PY'
import sys
raw = open(sys.argv[1], 'rb').read()
text = raw.decode('utf-8', errors='replace')
assert '101 Switching Protocols' in text, text[:500]
assert '"type":"ready"' in text or '"type": "ready"' in text, text[:1000]
assert 'xinz-fnos' in text or 'seven@' in text, text[-1000:]
print('ssh_ws=ok ready=yes shell_prompt=yes bytes=%d' % len(raw))
PY
