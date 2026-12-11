#!/usr/bin/env bash
# 生产冒烟：通过 fnbox Unix socket 调用已保存 SSH 主机的测试连接接口。
set -euo pipefail

SOCK="${1:-/vol1/@appcenter/fnbox/app.sock}"
HOST_ID="${2:-ssh-2d532aad47d8}"
BASE="http://localhost/app/fnbox"
JAR="$(mktemp)"
SESSION="$(mktemp)"
RESULT="$(mktemp)"
trap 'rm -f "$JAR" "$SESSION" "$RESULT"' EXIT

IDENTITY_HEADERS=(
  -H 'x-trim-userid: 1000'
  -H 'x-trim-username: seven'
  -H 'x-trim-isadmin: 1'
)

curl -sS --max-time 10 --unix-socket "$SOCK" "${IDENTITY_HEADERS[@]}" \
  -c "$JAR" -o "$SESSION" "$BASE/api/v1/session"

CSRF="$(python3 - "$SESSION" <<'PY'
import json, sys
payload = json.load(open(sys.argv[1]))
print(payload['data']['csrf'])
PY
)"

CODE="$(curl -sS --max-time 20 --unix-socket "$SOCK" "${IDENTITY_HEADERS[@]}" \
  -b "$JAR" -H "x-fnbox-csrf: $CSRF" -X POST \
  -o "$RESULT" -w '%{http_code}' "$BASE/api/v1/ssh/hosts/$HOST_ID/test")"

echo "ssh_test_http=$CODE"
python3 - "$RESULT" <<'PY'
import json, sys
payload = json.load(open(sys.argv[1]))
assert payload.get('ok') is True, payload
data = payload.get('data') or {}
assert data.get('ok') is True, data
print(f"ssh_test=ok auth={data.get('authType')} methods={data.get('allowedMethods')} fingerprint={data.get('fingerprint')}")
print(f"message={data.get('message')}")
if data.get('hint'):
    print(f"hint={data.get('hint')}")
PY
