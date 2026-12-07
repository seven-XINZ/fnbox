> 历史版本记录：文中 1Panel 仅作当时背景；1.15.0 起 FnBox 不依赖、不接管 1Panel 控制面。

# PR：FnBox 1.6.0 — Docker 运维闭环 + 全站定位跳转

## 0. 开工前真机实测（目标机 192.168.3.20，fnOS 1.2.1202）

在改代码前于目标机执行以下三条，结果作为本轮实现口径：

### a) Docker 根目录与驱动

```bash
docker info --format '{{.DockerRootDir}}|{{.Driver}}|{{.Name}}'
```

实测输出：

```text
/vol1/docker|overlay2|xinz-fnos
```

结论：安装目录候选以 `/vol1/docker` 同级为首选；存储池扫描从 `/vol1` 开始，而不是硬编码 `/var/lib/docker`。

### b) `docker system df -v` 结构与单位

实测四类汇总（`docker system df`）：

```text
TYPE            TOTAL     ACTIVE    SIZE      RECLAIMABLE
Images          121       20        14.96GB   4.752GB
Containers      21        13        1.073GB   201.3MB
Local Volumes   6         0         611.6kB   611.6kB
Build Cache     445       0         261.1MB   261.1MB
```

`docker system df -v` 分段为 `Images space usage`、`Containers space usage`、`Local Volumes space usage`、`Build cache usage`。`RECLAIMABLE` 是 Docker 的估算值，不等于实际释放字节；执行接口同时返回 `reclaimedEstimateBytes` 与执行前后 `dfDeltaBytes`，页面以 df 差值为准。

### c) `docker volume prune --help` 是否支持 `--filter all=false`

实测帮助只有：

```text
-a, --all           Remove all unused volumes
    --filter filter Filter output based on conditions provided
-f, --force         Do not prompt for confirmation
```

**没有 `--filter all=false`。** 因此 1.6.0 不对卷调用 `docker volume prune`：改为 `docker system df -v` 取 `LINKS`，再逐卷 `docker volume inspect` 复核，最后只对勾选的卷执行 `docker volume rm <name>`。命名卷默认不勾选，必须逐项确认。

补充实测：

- `docker builder prune` 不支持 `--dry-run`，只能按 `--filter id=<ID>` 逐条执行，避免全量清空。
- `docker system df --format '{{json .}}'` 可直接取得四类汇总。
- `docker images -a --format` 每行含 `Containers` 计数，可用于判断镜像是否被引用。
- `docker volume ls --format` 含匿名卷标记。
- `docker network inspect 1panel-network` 当前 `Containers` 为空；1Panel 资源仍默认排除在可删清单外。

## 1. 本轮改动

### T1 目录候选：Docker 安装目录优先、多选、记忆

- 新增 `GET /api/docker/root`：返回 `dockerRoot`、`driver`、`storageDir`、`composeProjects[]`；项目按 label `com.docker.compose.project` 与 `.working_dir` 聚合。
- 新增 `GET /api/paths/candidates`：返回 Docker 同级、Compose 工作目录、存储池、AppData、授权目录与上次选择；字段含 `exists/writable/freeBytes/fsId/usedBy`；排序为 Docker 同级优先，再按可用空间降序，同 `fsId` 分组。
- 新增 `POST /api/paths/validate`：按「存在或可创建 → 可写 → GUARDED → 授权范围」校验，跨文件系统返回 `warning`。
- 安装抽屉删除 `<datalist>` 与原生 autocomplete，改为可多选的候选卡片 + 自定义路径；Movies / TV / Music 可分别挂到不同目录。
- 选择写入 `settings.paths.byTemplate[tplId]`（数组），下次打开回填；导出配置包含该字段。

### T2 镜像来源：官方优先、社区显式免责

- `server/lib/media.js` 每个模板补齐 `officialImage`、`communityImages[]`、`imagePolicy='official-first'`；无可信社区源时 UI 显示「仅官方」。
- 安装抽屉固定官方 / 社区两档；社区档必须勾选免责，未勾选提交禁用；服务端同样校验，返回 `403 EIMAGE_CONSENT`。
- `deploy.json` 持久化 `image/imageSource/communityNote/imageDigest`，审计记录来源；卡片与详情显示「社区镜像」和摘要前 12 位。
- 服务端拒绝空镜像名与换行/控制字符，不按镜像名拦截；文档明确不背书授权与供应链。

### T3 定位跳转：切页 + 滚动 + 高亮

- 新增 `FB.goto(path, anchor)`：History 切页 → 两帧后 `scrollIntoView({block:'center'})` → `.flash` 2 秒；目标异步渲染用 `MutationObserver` 等待最多 3 秒，超时提示「目标未就绪」。
- 锚点统一 `data-anchor`：`svc-`、`container-`、`image-`、`network-`、`volume-`、`site-`、`cert-`、`app-`、`alert-`、`docker-config`。
- 已装卡片、仪表盘库存、联动引导、告警、1Panel 区块、镜像/网络/卷行内「查看」全部改为锚点跳转；外链单独标「新窗口打开」。

### T4 清理未使用资源：预演 → 逐项勾选 → 执行 → 审计

- 新增 `GET /api/docker/prune/preview?kind=images|networks|volumes|builder`：返回 `count/reclaimBytes/items[]`，每项含 `id/name/size/inUse/lastUsed/owner`。
- 四类语义拆分：
  - 镜像默认仅 dangling；「全部未使用」单独开关，并写明会删除所有未被引用镜像。
  - 网络只列未被容器引用的；bridge/host/none 与 1Panel 网络跳过。
  - 卷默认仅匿名且 `LINKS=0`，逐卷 inspect；命名卷逐项勾选并显示挂载点与项目。
  - 构建缓存独立清理，不影响镜像。
- `POST /api/docker/prune` 只接受 `{kind, ids}`，空 ids 直接 `400`；逐项执行并返回成功/失败原因，成功部分保留；执行后回写 df 与顶部四卡。
- 审计记录 id/name/size、估算回收、df 差值、操作人 uid、耗时。
- 顶部新增磁盘占用卡：镜像 / 容器 / 本地卷 / 构建缓存，各显示已占用、可释放与释放入口。

### T5 Docker 配置只读卡

- 概览新增配置卡：Socket、镜像加速、私有仓库、IPv6、日志切割、iptables、NVIDIA GPU、Live restore；来源 `/etc/docker/daemon.json`，解析失败显示原因。
- 「去修改」调用 `FB.goto('/settings', '#docker-config')`，不直接写 daemon.json，避免重启 Docker 影响 21 个容器。

## 2. 校验

```text
npm run check   → 121 通过，0 失败
npm test        → 98 通过，0 失败（1.5.0 基线 93）
node scripts/ui-check.mjs → 六视口全部通过
```

新增用例覆盖：目录候选 API、社区镜像未勾免责 `403 EIMAGE_CONSENT`、Docker daemon 只读 API、Docker 单位解析、`df -v` 解析。

## 3. 验收截图

- `docs/screenshots/accept-1.6-install-paths.png`：安装抽屉多目录
- `docs/screenshots/accept-1.6-prune-preview.png`：清理预演抽屉
- `docs/screenshots/accept-1.6-goto-flash.png`：跳转后高亮
