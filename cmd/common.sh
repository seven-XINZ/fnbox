#!/usr/bin/env bash
set -u
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${TRIM_APPDEST:-$(cd "$SCRIPT_DIR/.." && pwd)}"
# 兼容两种安装布局：
#   直铺（1.5.0 修复后全新安装）：$APP_DIR/server/dist/index.js
#   旧嵌套（历史 FPK 仅内嵌 app.tgz，或热更新残留到 app/）：$APP_DIR/app/server/dist/index.js
APP_ROOT="$APP_DIR"
if [ -d "$APP_DIR/server" ]; then
  APP_ROOT="$APP_DIR"
elif [ -d "$APP_DIR/app/server" ]; then
  APP_ROOT="$APP_DIR/app"
fi
DATA_DIR="${TRIM_PKGVAR:-$APP_DIR/var}"
ETC_DIR="${TRIM_PKGETC:-$APP_DIR/etc}"
LOG_DIR="$DATA_DIR/logs"
PID_FILE="$DATA_DIR/app.pid"
SETTINGS="$ETC_DIR/settings.json"
mkdir -p "$DATA_DIR" "$ETC_DIR" "$LOG_DIR" "$DATA_DIR/run" 2>/dev/null || true
log() { printf '%s %s\n' "$(date -Iseconds)" "$*" >>"$LOG_DIR/lifecycle.log" 2>/dev/null || true; }
json_get() { node -e 'try{const s=require(process.argv[1]);let v=s;for(const k of process.argv[2].split("."))v=v?.[k];process.stdout.write(String(v??""))}catch(e){}' "$SETTINGS" "$1" 2>/dev/null; }

# 运行时入口（node 启动脚本）。
app_entry() { printf '%s/server/dist/index.js' "$APP_ROOT"; }

# 安全解压 app.tgz：先列出成员，拒绝绝对路径与 ../ 越界；自建载荷不含符号链接。
safe_extract_tgz() {
  local archive="$1" dest="$2"
  [ -f "$archive" ] || return 1
  mkdir -p "$dest" 2>/dev/null || return 1
  if tar -tzf "$archive" 2>/dev/null | grep -Eq '(^/|(^|/)\.\./)'; then
    log "safe_extract: 拒绝不安全归档（含绝对路径或 ../ 成员）：$archive"
    return 2
  fi
  tar -xzf "$archive" -C "$dest" 2>/dev/null || return 3
  return 0
}

# 幂等补齐运行时文件：入口已存在则跳过；否则在候选 app.tgz 中查找并安全解压。
# 直铺优先解到 $APP_DIR；旧嵌套布局（$APP_DIR/app 已存在且根级无 server）解到 $APP_DIR/app。
ensure_app_files() {
  if [ -f "$APP_ROOT/server/dist/index.js" ]; then return 0; fi
  local candidates=()
  [ -f "$APP_DIR/app.tgz" ] && candidates+=("$APP_DIR/app.tgz")
  [ -f "$APP_ROOT/app.tgz" ] && candidates+=("$APP_ROOT/app.tgz")
  [ -f "$APP_DIR/app/app.tgz" ] && candidates+=("$APP_DIR/app/app.tgz")
  [ -f "$SCRIPT_DIR/../app.tgz" ] && candidates+=("$SCRIPT_DIR/../app.tgz")
  [ -f "$SCRIPT_DIR/app.tgz" ] && candidates+=("$SCRIPT_DIR/app.tgz")
  local archive="" c
  for c in ${candidates[@]+"${candidates[@]}"}; do
    if [ -f "$c" ]; then archive="$c"; break; fi
  done
  if [ -z "$archive" ]; then
    log "ensure_app_files: 入口缺失且未找到 app.tgz：$(app_entry)"
    return 1
  fi
  local dest="$APP_DIR"
  if [ "$APP_ROOT" = "$APP_DIR/app" ]; then dest="$APP_DIR/app"; fi
  if [ ! -d "$APP_DIR/server" ] && [ -d "$APP_DIR/app" ]; then dest="$APP_DIR/app"; fi
  log "ensure_app_files: 入口缺失，解压 $archive -> $dest"
  safe_extract_tgz "$archive" "$dest"
  local rc=$?
  if [ "$rc" -ne 0 ]; then log "ensure_app_files: 解压失败 rc=$rc archive=$archive"; return "$rc"; fi
  # 解压可能新建 server/，重新判定直铺/嵌套布局。
  if [ -d "$APP_DIR/server" ]; then APP_ROOT="$APP_DIR"
  elif [ -d "$APP_DIR/app/server" ]; then APP_ROOT="$APP_DIR/app"; fi
  if [ -f "$APP_ROOT/server/dist/index.js" ]; then
    log "ensure_app_files: 解压完成 APP_ROOT=$APP_ROOT"
    return 0
  fi
  log "ensure_app_files: 解压后仍缺少 $APP_ROOT/server/dist/index.js"
  return 4
}
