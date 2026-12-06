#!/bin/sh
# 只读探测：飞牛原生防护名单可能落在 iptables / nft / sqlite / json / 云端账号体系
# 不会新增、删除或修改任何规则。需要 root 时用 sudo -S 读取。
set -u
SUDO=""
if [ "$(id -u)" != "0" ]; then SUDO="sudo -S"; fi

echo "== 1. iptables =="
${SUDO} iptables -S 2>/dev/null | grep -Ei 'FNB|FNW|GUARD|DENY|ALLOW|DROP|REJECT' | head -40 || true
echo "-- chains"
${SUDO} iptables -L -n 2>/dev/null | head -40 || true
echo "== 2. nft =="
${SUDO} nft list ruleset 2>/dev/null | grep -Ei 'FNB|FNW|GUARD|DENY|ALLOW|drop|reject' | head -40 || true
echo "== 3. sqlite / json =="
for f in /vol1/@appdata/fnOS/*guard* /vol1/@appdata/fnOS/*firewall* /vol1/@appconf/fnOS/*guard* /vol1/@appdata/fnOS/*/guard*; do
  [ -e "$f" ] && echo "--- $f" && ls -l "$f"
done
find /vol1/@appdata /vol1/@appconf -maxdepth 3 -iname '*guard*' -o -iname '*firewall*' 2>/dev/null | head -30
echo "== 4. fnOS native service =="
${SUDO} ss -lntp 2>/dev/null | grep -Ei '5666|5667|guard|firewall|security' || true
ps -ef | grep -Ei 'guard|firewall|security' | grep -v grep | head -20 || true
echo "== 5. existing count =="
${SUDO} iptables -S 2>/dev/null | grep -cE 'DROP|REJECT' || true
