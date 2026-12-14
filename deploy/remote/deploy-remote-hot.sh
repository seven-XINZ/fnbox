#!/usr/bin/env bash
# fnbox 热更新：解包 FPK、备份当前应用目录、覆盖应用文件、重启并冒烟。
# 用法: deploy-remote-hot.sh <fpk-path>
set -euo pipefail

APP="/vol1/@appcenter/fnbox"
DATA="/vol1/@appdata/fnbox"
FPK="${1:?用法: $0 <fpk-path>}"
TS="$(date +%Y%m%d-%H%M%S)"
OUTER="$DATA/deploy-backup/stage-hot-$TS"
STAGE="$OUTER/app"
BACKUP_DIR="$DATA/deploy-backup/pre-hot-$TS"
SOCKET="$APP/app.sock"
IDENTITY_HEADERS=(
  -H 'x-trim-userid: 1000'
  -H 'x-trim-username: seven'
  -H 'x-trim-isadmin: 1'
)

log() { printf '\n[deploy-hot] %s\n' "$*"; }

[ -d "$APP" ] || { echo "缺少线上应用目录：$APP" >&2; exit 1; }
[ -f "$FPK" ] || { echo "缺少 FPK：$FPK" >&2; exit 1; }

log "解包 FPK 到 $OUTER/fpk"
mkdir -p "$OUTER/fpk" "$STAGE" "$BACKUP_DIR"
tar -xzf "$FPK" -C "$OUTER/fpk"
# 兼容两种 FPK 布局：
#   直铺（1.5.0 修复后全新安装包）：FPK 根直接含 server/，直接以解包目录作为暂存；
#   旧嵌套：FPK 根仅含 app.tgz，解包到 $STAGE 后再覆盖。
if [ -f "$OUTER/fpk/server/dist/index.js" ]; then
  STAGE="$OUTER/fpk"
  log "检测到直铺 FPK 布局，暂存目录=$STAGE"
elif [ -f "$OUTER/fpk/app.tgz" ]; then
  tar -xzf "$OUTER/fpk/app.tgz" -C "$STAGE"
  log "检测到旧嵌套 FPK 布局，已解包 app.tgz 到 $STAGE"
else
  echo "FPK 既无根级 server/ 也无 app.tgz，无法热更新：$FPK" >&2
  exit 1
fi
[ -f "$STAGE/server/dist/index.js" ] || { echo "暂存服务端缺少 dist/index.js" >&2; exit 1; }
[ -f "$STAGE/server/public/index.html" ] || { echo "暂存前端缺少 index.html" >&2; exit 1; }
[ -f "$STAGE/server/bin/linux-x64/fnos-cli" ] || { echo "暂存原生引擎缺失" >&2; exit 1; }

NEW_VERSION="$(node -e "console.log(require('$STAGE/package.json').version)")"
log "目标版本：$NEW_VERSION"

log "备份当前应用目录到 $BACKUP_DIR"
tar --exclude='fnbox/app.sock' -czf "$BACKUP_DIR/app-before-hot.tgz" -C /vol1/@appcenter fnbox
sha256sum "$APP/server/bin/linux-x64/fnos-cli" > "$BACKUP_DIR/fnos-cli.before.sha256"

STAGED_CLI="$(sha256sum "$STAGE/server/bin/linux-x64/fnos-cli" | awk '{print $1}')"
LIVE_CLI="$(sha256sum "$APP/server/bin/linux-x64/fnos-cli" | awk '{print $1}')"
[ "$STAGED_CLI" = "$LIVE_CLI" ] || { echo "fnos-cli 不一致，停止：$STAGED_CLI != $LIVE_CLI" >&2; exit 1; }

log "覆盖应用文件，保留 APP 顶层 owner/mode/ACL"
APP_OWNER_BEFORE="$(stat -c '%U:%G' "$APP")"
APP_MODE_BEFORE="$(stat -c '%a' "$APP")"
# 清理旧编译产物与哈希前端资源，避免源码删除后旧文件继续留在线上目录。
# 完整应用目录已在上面备份，且这里只删除可由载荷重建的生成目录。
rm -rf "$APP/server/dist" "$APP/server/public/assets"
find "$STAGE" -mindepth 1 -maxdepth 1 -exec cp -a {} "$APP"/ \;
APP_OWNER_AFTER="$(stat -c '%U:%G' "$APP")"
APP_MODE_AFTER="$(stat -c '%a' "$APP")"
[ "$APP_OWNER_BEFORE" = "$APP_OWNER_AFTER" ] || { echo "APP 顶层 owner 被改变：$APP_OWNER_BEFORE -> $APP_OWNER_AFTER" >&2; exit 1; }
[ "$APP_MODE_BEFORE" = "$APP_MODE_AFTER" ] || { echo "APP 顶层 mode 被改变：$APP_MODE_BEFORE -> $APP_MODE_AFTER" >&2; exit 1; }
if command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
  sudo chown -R "$APP_OWNER_BEFORE" \
    "$APP/server" "$APP/ui" "$APP/package.json" "$APP/openapi.json" "$APP/LICENSE" "$APP/PRIVACY.md" \
    2>/dev/null || true
fi

log "重启 fnbox"
if [ -x /tmp/restart_fnbox.sh ]; then
  bash /tmp/restart_fnbox.sh > "$BACKUP_DIR/restart.log" 2>&1 || true
else
  appcenter-cli restart fnbox > "$BACKUP_DIR/restart.log" 2>&1 || true
fi

SESSION_JSON="$BACKUP_DIR/session.json"
READY=0
for i in $(seq 1 90); do
  if [ -S "$SOCKET" ]; then
    CODE="$(curl -sS --max-time 8 --unix-socket "$SOCKET" "${IDENTITY_HEADERS[@]}" -o "$SESSION_JSON" -w '%{http_code}' "http://localhost/app/fnbox/api/v1/session" 2>/dev/null || true)"
    if [ "$CODE" = "200" ] && python3 - "$SESSION_JSON" "$NEW_VERSION" <<'PY'
import json, sys
try:
    payload = json.load(open(sys.argv[1]))
except Exception:
    raise SystemExit(1)
data = payload.get('data') or {}
raise SystemExit(0 if payload.get('ok') is True and data.get('version') == sys.argv[2] else 1)
PY
    then
      READY=1
      break
    fi
  fi
  sleep 1
done

if [ "$READY" != "1" ]; then
  echo "新服务未在 90 秒内就绪。备份目录：$BACKUP_DIR" >&2
  echo "--- restart.log ---" >&2
  sed -n '1,160p' "$BACKUP_DIR/restart.log" >&2 || true
  echo "--- latest logs ---" >&2
  ls -lt "$DATA/logs" 2>/dev/null | head -10 >&2 || true
  exit 1
fi

log "只读冒烟：入口、导航、访问地图、告警、Docker"
curl -sS --max-time 10 --unix-socket "$SOCKET" "${IDENTITY_HEADERS[@]}" -o "$BACKUP_DIR/index.html" -w 'index=%{http_code}\n' "http://localhost/app/fnbox/"
grep -q '/app/fnbox/assets/index-' "$BACKUP_DIR/index.html" || { echo "新入口资源引用异常" >&2; exit 1; }
curl -sS --max-time 15 --unix-socket "$SOCKET" "${IDENTITY_HEADERS[@]}" -o "$BACKUP_DIR/nav.json" -w 'nav=%{http_code}\n' "http://localhost/app/fnbox/api/v1/nav"
curl -sS --max-time 15 --unix-socket "$SOCKET" "${IDENTITY_HEADERS[@]}" -o "$BACKUP_DIR/access-map.json" -w 'access_map=%{http_code}\n' "http://localhost/app/fnbox/api/v1/access-map"
curl -sS --max-time 15 --unix-socket "$SOCKET" "${IDENTITY_HEADERS[@]}" -o "$BACKUP_DIR/alerts.json" -w 'alerts=%{http_code}\n' "http://localhost/app/fnbox/api/v1/alerts"
curl -sS --max-time 15 --unix-socket "$SOCKET" "${IDENTITY_HEADERS[@]}" -o "$BACKUP_DIR/docker.json" -w 'docker=%{http_code}\n' "http://localhost/app/fnbox/api/v1/docker/containers"

python3 - "$BACKUP_DIR" <<'PY'
import json, pathlib, sys
base = pathlib.Path(sys.argv[1])
for name in ['nav.json', 'access-map.json', 'alerts.json', 'docker.json']:
    payload = json.loads((base / name).read_text())
    assert payload.get('ok') is True, (name, payload)
nav = json.loads((base / 'nav.json').read_text())
pages = (nav.get('data') or {}).get('pages') or []
assert len(pages) == 36, f'nav pages={len(pages)}'
print(f'nav_pages={len(pages)} access_map=ok alerts=ok docker=ok')
PY

NEW_PID="$(ps -o pid=,user=,cmd -C node | grep '/vol1/@appcenter/fnbox/server/dist/index.js' | awk '{print $1}' | head -1 || true)"
echo "new_pid=$NEW_PID"
echo "$BACKUP_DIR" > "$DATA/deploy-backup/latest-hot-backup.txt"
log "热更新部署成功；备份：$BACKUP_DIR"
