# IP 访问地图（M9）

离线、自托管的访问来源地图。底图为仓库内的 SVG，不请求任何在线瓦片、外部 IP 定位接口或 WebGL；归属地查询只读本地 CSV。页面从 OpenResty / Nginx 的 `access.log` 增量采集，5 秒聚合一次，原始事件只在内存保留 12 分钟。

## 页面能力

- **访问 / 拦截**双档：同一批点位、同一坐标，只切换配色与计数口径；拦截包含 403/444/429、`X-Fnbox-Blocked` 响应头与 `/waf` 命中。
- **5m / 1h / 24h** 三档时间窗：5m 走内存环形窗口，1h/24h 读按天 rollup，保留 7 天。
- **世界 / 中国**两套底图：世界图用等距圆柱投影，中国图复用同一套经纬度坐标并按 `getScreenCTM()` 换算屏幕位置，气泡不会错位。
- **实时**：SSE `map.tick` 每 5 秒推一次；断线自动重连，失败时退回 5 秒轮询。页面隐藏时停止 Canvas 流星动画。
- **气泡**：最新 5 秒内出现的地区闪 3 次（每次 1.2 秒）；半径随事件年龄按 `26 × (0.3 + 0.7 × e^(-age/90))` 衰减，最短 10 秒、最长 90 秒完成收缩。
- **流星**：从 HUB 飞向新事件点位，飞行 1200ms、间隔 300ms，22% 尾长、16 段隔段绘制、平方衰减；到达后 240ms 扩散环。连续两帧耗时超过 8ms 时自动从 8 条并发降到 6、4。
- **联动**：点气泡写入 `?province=<地区>` 并打开命中抽屉；点省份热力格只筛该省；抽屉里的 IP 默认掩码到 `/24`。
- **空态**：没有日志、没有归属地库、没有站点时均有明确提示，不伪造数据。

## 日志接入

支持两种常见格式：

1. **FnBox 归一格式**（推荐，便于自定义 Nginx `log_format`）：

   ```text
   $remote_addr|$time_iso8601|$host|$request_method|$request_uri|$status|$body_bytes_sent|$http_referer|$http_user_agent|$request_time|-|$http_x_forwarded_for
   ```

   共 12 列，至少 9 列；第 10 列请求耗时与第 11 列占位不参与归属。

2. **Nginx combined**：自动识别 `remote_addr - user [time] "METHOD URI HTTP/x" status bytes "referer" "ua"`。

采集特性：

- `inode + offset` 增量读取，单轮最多 8MB；文件轮转（inode 变化）与截断自动重开。
- 末尾没有换行的半行不回退消费，下一轮补齐后再解析，避免丢日志。
- 同一文件多路径去重；目录会挑选 `*.log`、`*.log.N` 与名字含 `access` 的文件。
- **归属地库就绪前暂停读取**：避免首次启动时把所有日志判为 `skipped` 后永久跳过。上传 CSV 后游标重置并重放一次。
- 解析失败只累计 `skipped`，不会让采集循环退出；错误与计数在「数据链路」卡片可见。

## 可信代理

默认 `trustedProxies` 为空：**忽略 `X-Forwarded-For`，按直连地址归属**。只有直连地址命中可信代理 CIDR（或本机私网地址）时，才从 XFF 从右向左取第一个非私网、非可信地址。

OpenResty 前置场景建议填容器网段或反代地址，例如：

```json
"trustedProxies": ["172.18.0.0/16"]
```

未配置时页面会显示黄色提醒，不会悄悄使用伪造的 XFF。

## 归属地 CSV

仅支持离线 CSV，格式：

```csv
start,end,country,province,lat,lon
1.0.0.0,1.0.0.255,中国,北京市,39.90,116.40
```

- IP 段闭区间，按 `start` 升序；查询用二分，LRU 缓存 4096 条。
- 至少 10000 行，少于 1 万行拒绝导入（`400 ETOOSMALL`），避免残缺库造成大面积「未知」。
- `.xdb`、`.mmdb` 明确返回 `415 EFORMAT`，要求先转换成 CSV；不做静默降级，也不把二进制库打进安装包。
- 文件落在 `data/map/regions.csv`，上传即热加载；页面提供格式示例与复制按钮。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/map/meta` | 日志路径、采集计数、归属地状态、HUB、隐私口径 |
| GET | `/api/map/summary?range=5m\|1h\|24h&mode=access\|block&scope=world\|cn` | 聚合结果：`top`、`regions`、`series`、`total` |
| GET | `/api/map/hits?code=&mode=&limit=` | 命中列表；IP 掩码 `/24`；viewer 403 |
| GET | `/api/map/hits/export?confirm=EXPORT` | 导出原始 IP CSV；仅 admin，写审计 |
| POST | `/api/map/hub` | 设置 HUB 名称与经纬度 |
| POST | `/api/map/geo/upload` | 上传 CSV 归属地库（`text/csv` 或 JSON `{csv}`） |

SSE 复用 `/api/events/stream?topics=map`，事件名 `map.tick`，载荷含 `ts/total/top/regions/series`，单条约 5.7–7.2KB、最多 30 个地区 + `other` 汇总。

## 隐私边界

| 场景 | 处理 |
| --- | --- |
| 入库 / 聚合 | IP 掩码到 `/24` 后再存 |
| viewer | 只返回地区聚合，命中列表 403 |
| operator / admin | 命中列表返回掩码 IP |
| admin 导出原始 IP | 需 `confirm=EXPORT` 二次确认，并写审计（`danger`） |
| 原始事件 | 只存在内存 12 分钟，不落盘 |

地图页不引入任何外部请求；验收脚本会统计页面请求，出现非本机地址即失败。

## 性能与验收

- 单条 tick ≤ 8KB、最多 30 个地区、DOM 气泡 ≤ 40。
- Canvas 帧耗时连续两次 > 8ms 时并发 8 → 6 → 4；标签页隐藏时 `requestAnimationFrame` 停止。
- 支持 `prefers-reduced-motion`：关闭闪烁与流星，保留点位和计数。
- 12 条自动断言：

```bash
node scripts/map-accept.mjs
```

覆盖离线、5 秒节奏、年龄衰减、闪烁、双档、规模、流星、线宽、降级、后台停帧、无障碍与省份联动。当前结果：12 通过，0 失败。

## 四张验收图

- `docs/screenshots/map-access-world.png`
- `docs/screenshots/map-block-world.png`
- `docs/screenshots/map-access-cn.png`
- `docs/screenshots/map-block-cn.png`

截图使用本地测试夹具（30 个省级地区、每地区 3 次请求），不包含任何真实用户 IP。
