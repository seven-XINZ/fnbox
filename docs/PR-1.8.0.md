> 历史版本记录：文中 1Panel 仅作当时背景；1.15.0 起 FnBox 不依赖、不接管 1Panel 控制面。

# PR：FnBox 1.8.0 — 运维底座 + 媒体流水线

分支：`feat/1.8.0`　基准：`main 1.5.0`（1.6 实现作为 P1 基础保留）　目标机：192.168.3.20（fnOS 1.2.1202，Node 22，Docker 28.5.2）

## 开工实测（未实测不改代码）

```sh
$ docker info --format '{{.DockerRootDir}}|{{.Driver}}|{{.Name}}'
/vol1/docker|overlay2|xinz-fnos
```

`docker system df -v` 首段为 `Images space usage:`，列是 `REPOSITORY TAG IMAGE ID CREATED SIZE SHARED SIZE UNIQUE SIZE CONTAINERS`，存在大量 `<none>`；`Reclaimable` 是估算，清理后以实际 `df` 回写为准。

```sh
$ docker volume prune --help | grep -i filter
  --filter filter   Provide filter values (e.g. "label=<label>")
```

**没有 `--filter all=false`。** 因此卷清理不使用 `docker volume prune`：先 `docker system df -v` 取 LINKS，再逐卷 `docker volume inspect`，只对逐项勾选的卷执行 `docker volume rm <name>`。

补充实测：`/vol1/1000/media` 与 `/vol1/1000/docker` 同为 `%d=64768`；`/vol1/media` 不存在；8005 `/System/Info/Public` 返回 `ProductName: Jellyfin Server`、`Version 10.10.0`，`/System/Info` 为 200；`docker ps` 可见 `Emby` 与 `moviepilot-v3`，qB 未运行。

## 做了什么

### M0 底座
- `server/core/jobs.js`：Job 模型、并发 3、resourceKey 互斥、idemKey 30 分钟去重、AbortController、3s 兜底终态、日志尾 500、持久化。
- `server/core/events.js`：环形 500、按天 JSONL 7 天、`emit('域.动作.结果')`、SSE topics、`Last-Event-ID` 补发、15s 心跳、20/s 合并。
- `server/core/audit.js`：append-only 日 JSONL + index，查询/导出；写接口自动审计。
- `server/core/errors.js`：ApiError 与统一错误码；前端只认 code。

### M1 Docker
- `/api/docker/root`、`/api/paths/candidates`（新增 `media-root`，Docker 与媒体共用）。
- 四类清理预演与按 ids 执行；磁盘卡、daemon 只读配置卡、1Panel 在用项跳过。
- OpenResty 接管：发现外部容器 → 确认词 → 备份配置 → 受控写入 conf.d → `-t` 校验 → reload；不接管 1Panel 面板，不停止/重建原容器。
- 卷逐卷 inspect，命名卷默认不勾选；无 ids 请求 `400 EIDS_REQUIRED`。

### M3 媒体
- 三档镜像与 `docker manifest inspect` 预检；deploy 记 `imageSource/customNote/digest`。
- 命名审计/修复、五类源探测、六组件探针、库三要素锁、联动依赖硬校验、60s 刷新去重、webhook token 仅 hash。
- 媒体库诊断页与深链按钮；`docs/media-pipeline.md` 写清端口、路径、硬链接、CD2、strm 与镜像规则。

### M4/M5 治理
- operator/viewer + Token + 会话踢下线；cron 补跑/锁；通知模板白名单与合并；备份 manifest/hash/保留 5；服务端口白名单；健康趋势。

### M8 UI
- 导航 5 组；六圆环；审计页；三档视口断言。
- `grep -rn setInterval web/` 为 0；不新增依赖。

## 验收

```sh
npm run check    # 0 error 0 warning（129 项）
npm test         # 128 通过 0 失败
node scripts/ui-check.mjs   # 六视口全部通过
```

真实 NAS 的 `/api/docker/root`、`/api/paths/candidates` curl 输出见 `docs/验收-1.8.0.md`。

## 风险与边界

- 8005 是 Jellyfin 兼容播放端，不替代库存；无建库能力只给清单与深链。
- 8005 无 API 时刷新只碰 mtime 并标注，不假装成功。
- 1Panel 在用的网络/卷不进入可删列表；卸载仍走四步手动确认。
- 不改 `daemon.json`、不重启 Docker；不引入第三方依赖或图表库。
