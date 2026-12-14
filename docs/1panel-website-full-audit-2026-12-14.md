# 1Panel 网站导航全量审计与 fnbox 1.5.7 补齐记录

> 审计时间：2026-12-14（Asia/Shanghai）
> 审计对象：1Panel v2 官方文档、1Panel v1 文档、NAS 真机 1Panel v2.6.0 / OpenResty 容器、fnbox 1.5.6 代码与 NAS 只读快照。
> 原则：先盘点真实 UI/功能/日志，再只实现 fnbox 后端可验证的能力；商业版、宿主级或无法安全写回的能力明确标记为缺口，不伪造成功状态。

## 1. 结论

1Panel 网站导航不是单个“站点列表”，而是由 **网站、证书、DNS 管理、模板、运行环境** 五个顶层模块组成。网站详情内又分为 **基本、日志、资源/配置文件** 三个主标签；v2 基本设置包含 17 个分区。

fnbox 1.5.6 已覆盖主链路：站点列表、五顶层导航、证书/DNS/模板/运行环境、建站向导、14 个设置页、Basic Auth、HTTPS、伪静态、防盗链、重定向、备份恢复和站点日志读取。

本轮 1.5.7 继续补齐：

- 网站列表新增 **分组筛选**。
- 设置中心从 14 页扩展到 18 页：新增 **负载均衡、CORS、真实 IP、PHP** 独立页。
- 日志页对齐 1Panel 的主要操作：
  - 全部/访问/错误日志筛选；
  - 100/300/1000/2000 行尾部读取；
  - 10 秒轮询实时追踪；
  - 复制、下载；
  - 清空日志（后端白名单路径、确认词、审计）；
  - 日志记录开关（受管 `access_log off; error_log off;` 片段，保存时 `nginx -t` 校验）。
- 负载均衡支持 upstream 名称、轮询/最少连接/IP Hash、多后端和根路径代理片段。
- PHP 页支持选择已存在 PHP 运行环境并生成 `fastcgi_pass` location。

仍未伪装完成的能力见第 5 节。

## 2. 1Panel 网站导航完整 IA

### 2.1 顶层导航

| 顶层模块 | 1Panel 能力 | fnbox 状态 |
|---|---|---|
| 网站 | 网站列表、创建、分组、默认站点、默认页面、批量启停/删除、配置、备份、恢复、删除 | 1.5.6 已具备主流程；1.5.7 增加分组筛选 |
| 证书 | ACME 账户、申请证书、上传证书、自签证书、DNS 账户、续签、同步/应用、下载、删除、接管 | 1.5.6 已具备证书中心主流程；ACME 账户和 DNS 账户已有后端接口 |
| DNS 管理 | DNS 服务商账户 CRUD、证书申请时选择 DNS 验证 | 1.5.6 已具备账户 CRUD |
| 模板 | 伪静态模板、建站模板、导入/导出/删除 | 1.5.6 已具备模板列表与 CRUD |
| 运行环境 | PHP、Java、Node.js、Go、Python、.NET 运行环境；PHP 扩展、缓存、配置和生命周期 | 1.5.6 已具备通用运行环境 CRUD/动作；1.5.7 网站设置内增加 PHP FastCGI 入口 |

### 2.2 网站列表

1Panel v2 列表支持：

- 按 **类型、分组、名称** 筛选；
- 展示名称、类型、网站目录、状态、协议、过期时间、证书到期时间、备注；
- 单行启动/停止、配置、备份、恢复、更多操作；
- 批量启动、停止、重启、删除、设置；
- 创建网站、分组、默认站点、默认页面；
- 多节点环境下选择当前节点；fnbox 当前只管理本机 OpenResty 容器，不虚构多节点。

fnbox 1.5.7 列表已有：

- 业务网站/全局配置二级视图；
- 搜索域名、文件、上游、目录、备注、分组、监听端口；
- 状态、类型、分组筛选；
- 批量启用、停用、删除；
- 分组创建、设默认、重命名、删除；
- 默认站点、五类默认页面入口；
- 行内配置、日志、备份、恢复、启停、删除、元数据。

### 2.3 创建网站类型

1Panel v2 支持：

1. 一键部署应用网站；
2. PHP、Java、Node.js、Go、Python、.NET 运行环境网站；
3. 反向代理网站；
4. 静态网站；
5. PHP 或静态网站的子网站；
6. TCP/UDP 代理。

fnbox 1.5.6/1.5.7 已实现：

- 反向代理；
- 静态网站；
- 运行环境网站（PHP 生成 FastCGI，其他运行时生成反向代理）；
- 一键部署入口（诚实跳转到应用商店，不伪造应用部署后端）；
- 域名、附加域名、端口、HTTPS、证书选择、IPv6、分组、备注。

未实现：PHP/静态子网站、TCP/UDP 代理的完整 stream 配置生命周期。原因是 fnbox 当前站点解析和保存闭环面向 HTTP/HTTPS server 块；stream 块需要独立解析、校验和列表模型，不能用 HTTP 站点接口伪装。

## 3. 网站配置：基本、日志、资源

1Panel v2 网站配置主标签为 **基本、日志、资源**。基本配置按网站类型显示 17 个分区；TCP/UDP 代理只显示其他和 TCP/UDP 配置。

| # | 1Panel 分区 | 官方要点 | fnbox 1.5.7 状态 |
|---|---|---|---|
| 1 | 域名设置 | 主域名、附加域名、端口、SSL 开关 | 已实现：域名/端口/附加域名草稿改写，保存走 `sites/action=save` |
| 2 | 网站目录 | root、运行目录、运行用户/用户组、目录结构说明 | 已实现 root/运行目录；运行用户组未做容器内 chown 写操作 |
| 3 | 默认文档 | index 顺序编辑 | 已实现 |
| 4 | 流量限制 | 限制方案、并发请求、单 IP 并发、流量阈值 | 已实现 Nginx `limit_req`/`limit_conn` 受管片段；方案预设仍可继续细化 |
| 5 | 反向代理 | 名称、匹配规则、目标 URL、缓存、WebSocket、SNI、文本替换、代理缓存 | 已实现基础 location/proxy_pass/WebSocket 片段；缓存规则和文本替换未完整 UI 化 |
| 6 | 负载均衡 | upstream 名称、备注、地址、权重、最大失败次数、最大连接、策略；代理时引用 `http://<名称>` | 1.5.7 已实现名称、策略、多后端、根路径代理；权重/失败次数/最大连接/健康检查未完整 UI 化 |
| 7 | 密码访问 | 全局或按路径 Basic Auth、用户名/密码/备注 | 已实现全局 Basic Auth，即时 API 写入 |
| 8 | CORS | 来源、方法、请求头、凭证、预检缓存 | 1.5.7 独立页；已实现来源/方法基础片段，凭证和预检缓存待补 |
| 9 | HTTPS | HTTP 跳转/允许/禁止、HSTS、HTTP3、证书、ACME、协议、加密算法 | 已实现证书绑定和 TLS 基础；HSTS/HTTP3/密码套件 UI 未完整实现 |
| 10 | 真实 IP | 可信 CIDR、IP Header、日志真实 IP | 1.5.7 独立页；已实现 `set_real_ip_from`/`real_ip_header` 片段 |
| 11 | 伪静态 | 模板方案、Nginx rewrite 编辑器、保存并重启/保存并重载 | 已实现预设和自定义 rewrite 受管块 |
| 12 | 防盗链 | 扩展名、Referer 白名单、空来源、响应状态 | 已实现 Referer 受管片段 |
| 13 | 重定向 | 名称、类型、域名、路径、目标 URL、保留参数 | 已实现 301/302 受管片段 |
| 14 | PHP | 切换 PHP 运行环境、快速配置、PHP/FPM 配置入口 | 1.5.7 已实现 PHP 运行环境选择和 FastCGI location；FPM/PHP ini 编辑未实现 |
| 15 | 资源 | 关联数据库，备份网站时同时备份数据库 | 未实现：fnbox 数据库模块与站点备份尚无关联模型，不能伪造关联 |
| 16 | 其他 | 主域名、分组、备注、IPv6 | 已实现分组/备注元数据；域名和 IPv6 在域名设置/建站向导中 |
| 17 | TCP/UDP 配置 | 协议、监听端口、上游负载均衡 | 未实现：需要 stream 配置模型和独立校验 |

### 3.1 日志能力对照

1Panel 网站日志官方能力：

- 查看正常日志和错误日志；
- 开启/关闭日志记录；
- 实时追踪日志内容；
- 下载日志文件；
- 清空日志内容。

fnbox 1.5.7 实现：

| 能力 | 实现方式 | 边界 |
|---|---|---|
| 访问/错误日志读取 | `GET /api/v1/sites/logs?file=...&tail=...`，从站点配置解析 `access_log`/`error_log`，容器内 `tail` | 只读取当前站点配置可解析的日志路径和默认 OpenResty 日志 |
| 类型筛选 | 前端按 `kind=access/error` 过滤 | 不改变后端日志文件集合 |
| 尾部行数 | 100/300/1000/2000 | 后端上限 2000 行 |
| 实时追踪 | 10 秒静默轮询，可开关 | 不是 WebSocket 真流式 tail；弱网下可能有间隔 |
| 下载 | 前端 Blob 下载当前日志文本 | 不经过后端文件下载接口，不暴露服务器路径遍历 |
| 复制 | Clipboard API | 浏览器拒绝时提示下载 |
| 清空 | `POST /api/v1/sites/action=logs-clear`，后端只允许清空当前配置解析出的日志路径，要求 `confirm=APPLY`，写审计 | 截断容器内文件，不可恢复；UI 二次确认并建议先下载 |
| 日志开关 | 前端生成 `access_log off; error_log off;` 受管 server 片段，保存时 `nginx -t` | 恢复开启时移除 fnbox 受管片段，不覆盖用户原有日志指令 |

### 3.2 网站操作

1Panel v2 网站操作包括：

- 默认站点；
- 默认页面：404、网站不存在、静态默认页、PHP 默认页、网站停用页；
- 开启/停止网站；
- 设置过期时间，到期自动停止；
- 删除网站：强制删除、删除关联应用、删除备份。

fnbox 1.5.6 已实现默认站点、五类默认页面、启停、删除和备份恢复。尚未实现：

- 网站过期时间与到期自动停止调度；
- 删除时联动删除 1Panel 应用；
- 删除时联动删除备份；
- 强制删除的错误跳过语义。

这些操作涉及应用、备份和定时任务联动，必须有明确后端事务和回滚，不能只在前端放按钮。

## 4. 证书、DNS、模板、运行环境

### 4.1 证书

1Panel 证书中心包含 ACME 账户、证书列表、申请、上传、自签、DNS 验证、续签、同步、应用、下载、删除和接管。

fnbox 已有：

- 证书列表与到期状态；
- 上传/自签/申请相关接口；
- DNS 账户；
- 证书绑定到站点；
- 批量证书申请；
- 证书下载；
- 接管已有证书的接口。

仍需继续对齐：续签任务状态、ACME 账户完整表单、证书同步到多个站点、证书部署失败回滚的 UI 细节。

### 4.2 DNS 管理

fnbox 已支持 DNS 账户本地密封存储和 CRUD；证书申请可选择 DNS 账户。后续需要补齐各服务商字段模板、连通性测试和 DNS 记录预览。

### 4.3 模板

fnbox 已支持伪静态/建站模板列表和 CRUD。后续可补模板导入导出、适用网站类型和一键应用到站点。

### 4.4 运行环境

fnbox 已支持通用运行环境 CRUD、动作、PHP 扩展、缓存清理和建站时选择。1.5.7 增加网站设置内 PHP FastCGI 片段。后续需要按 Java/Node.js/Go/Python/.NET 分别提供端口、启动命令、健康检查和进程管理表单，而不是只使用通用容器字段。

## 5. 明确未实现或不伪造的能力

1. **TCP/UDP 代理网站**：需要 stream 块解析、监听端口冲突检测、上游负载均衡和独立状态模型。
2. **PHP/静态子网站**：需要子目录/子站点继承、root/alias 和父站点关系模型。
3. **网站资源关联数据库**：需要站点-数据库关联表、备份联动和恢复一致性。
4. **网站过期自动停止**：需要持久化过期时间、调度器、到期审计和恢复策略。
5. **删除网站联动应用/备份**：需要应用卸载、备份删除、目录删除的事务与回滚。
6. **反向代理缓存与文本替换**：需要缓存目录、缓存键、清理动作和替换规则模型。
7. **负载均衡高级参数**：权重、最大失败次数、最大连接、被动/主动健康检查。
8. **HTTPS 高级项**：HSTS、HTTP/3、TLS 协议/密码套件、OCSP Stapling。
9. **PHP-FPM/PHP ini 编辑**：需要进入 PHP 容器或挂载配置，不能只改 Nginx。
10. **网站访问统计/监控**：1Panel 专业版/企业版能力，包含访问趋势、请求日志、采集保留和 CDN 真实 IP；fnbox 不伪造商业版后端。
11. **日志真流式追踪**：当前为 10 秒轮询；后续可增加 WebSocket 或容器 `tail -f` 会话。
12. **日志切割/轮转**：当前只支持读取、下载、清空和开关，不实现 logrotate 策略。

## 6. NAS 真机现状与 `1p.xinz.fun:4443` 处理方案

### 6.1 只读侦察结果

- NAS 主机：`xinz-fnos`，内网 `192.168.3.20`。
- 1Panel 版本：v2.6.0。
- OpenResty 容器：`1Panel-openresty-dBxw`，镜像 `1panel/openresty:1.31.9.1-2-1-noble`，host 网络。
- 1Panel 配置目录：`/vol1/1000/docker/1panel/www/conf.d`。
- 站点目录：`/vol1/1000/docker/1panel/www/sites`。
- OpenResty 已监听：
  - `8080`：HTTP 站点入口；
  - `4444`：SSL + PROXY protocol 站点入口；
  - `4443`：stream 前置端口，按 SNI/来源分流到 `4444`、`8082` 或 `8081`。
- 飞牛宿主 Nginx 进程监听 `80/443/5666`；现有 `www.xinz.fun` 站点通过 proxy include 转发到 `192.168.3.20:5666`。
- `1p.xinz.fun` 已解析到 NAS 公网 IPv4/IPv6；未配置显式 `server_name 1p.xinz.fun` 时，`4443` 会落入默认 server（当时命中 `api.xinz.fun` 的 One API 上游）。
- NAS 上的 1Panel 核心是宿主进程 `/usr/bin/1panel-core`，监听 `*:26911`，使用 HTTPS 和 `*.xinz.fun` 证书；带 `Host: 1p.xinz.fun` 访问返回 1Panel v2 SPA，其他 Host 返回 `Access Temporarily Unavailable`。因此 `1p.xinz.fun:4443` 的实际目标确定为 NAS 1Panel 核心，而不是 fnbox。

### 6.2 已执行的可逆入口配置

2026-12-14 15:40（UTC+8）在 OpenResty `conf.d` 新增：

```text
/vol1/1000/docker/1panel/www/conf.d/1p.xinz.fun.conf
```

配置要点：

1. 监听 `8080` 与 `4444 ssl proxy_protocol`；
2. `server_name 1p.xinz.fun`；
3. 复用 `/www/fnbox-certs/www.xinz.fun/fullchain.pem` 通配证书；
4. `location /` 反代到 `https://127.0.0.1:26911`；
5. 保留 `Host $http_host`，设置 `X-Forwarded-Proto https`、`X-Forwarded-Port 4443`、WebSocket 升级头；
6. 上游 HTTPS 使用 `proxy_ssl_server_name on`、`proxy_ssl_name 1p.xinz.fun`、`proxy_ssl_verify off`，因为核心使用本机通配证书且由 OpenResty 终止公网 TLS；
7. 日志目录为 `/vol1/1000/docker/1panel/www/sites/1p.xinz.fun/log`。

首次写入时把 `proxy_pass` 直接放在 server 块，`nginx -t` 报 `"proxy_pass" directive is not allowed here`；当时未 reload，运行中的 OpenResty 未受影响。修正为 `location / { ... proxy_pass ...; }` 后 `nginx -t` 通过并 reload。

验证结果：

- NAS 本机 `https://1p.xinz.fun:4443/`：HTTP/2 200，5908 bytes，标题 `loading...`；
- 静态资源 `/assets/js/index-CtkHdder.js`：200，289027 bytes，`content-type: text/javascript`；
- 外网 IPv4 `https://1p.xinz.fun:4443/`：200，证书为 Let's Encrypt `*.xinz.fun`，有效期至 2027-01-18；
- NAS 本机 IPv6 访问：200，5908 bytes；云主机直连 IPv6 失败是云主机自身无 IPv6 路由，不是 NAS 监听缺失；
- 浏览器打开 `https://1p.xinz.fun:4443/login`：标题 `1Panel`，显示用户名、密码和登录按钮；
- 抽样既有站点仍由各自 server 处理：`api.xinz.fun` 返回 One API，`www.xinz.fun` 返回飞牛 fnOS 页面。

### 6.3 回滚

写入前备份：

```text
/vol1/1000/backups/conf.d-pre-1p-20261214-154031.tar
/vol1/1000/backups/conf.d-pre-1p-20261214-154002.tar
/vol1/1000/backups/1p.xinz.fun.conf.pre-20261214-154031
```

恢复单个配置并校验：

```bash
sudo -n cp /vol1/1000/backups/1p.xinz.fun.conf.pre-20261214-154031 \
  /vol1/1000/docker/1panel/www/conf.d/1p.xinz.fun.conf
sudo -n docker exec 1Panel-openresty-dBxw nginx -t
sudo -n docker exec 1Panel-openresty-dBxw nginx -s reload
```

如需完全移除入口：

```bash
sudo -n rm /vol1/1000/docker/1panel/www/conf.d/1p.xinz.fun.conf
sudo -n docker exec 1Panel-openresty-dBxw nginx -t
sudo -n docker exec 1Panel-openresty-dBxw nginx -s reload
```

若新增配置导致 `nginx -t` 失败，不执行 reload，直接删除新文件并恢复原 `conf.d` 备份。fnbox 自身仍通过既有 `www.xinz.fun:4443/app/fnbox/` 飞牛网关入口访问；本次没有把 fnbox Unix socket 直接暴露到公网，也没有伪造 `x-trim-*` 管理员头。

## 7. 验证记录

- `npm test`：224/224 pass、0 fail；UI 体检 100/100。
- TypeScript 构建与 Vite 生产构建通过。
- 后端 `logs-clear` 仅允许清空当前站点配置解析出的日志路径，要求 `APPLY` 并写审计。
- 前端契约测试覆盖 18 个设置导航、日志筛选/下载/复制/清空/开关、负载均衡、PHP、分组筛选和后端动作白名单。
- 1.5.7 已热更新部署到 NAS，socket 健康检查返回 `1.5.7`，前端资源 hash 与本地构建一致；真机只读站点数据为 19 个业务站点、2 个全局配置，日志接口可读取访问/错误日志。
- `1p.xinz.fun:4443` 已完成生产配置并通过 NAS 本机、外网 IPv4、IPv6 本机和浏览器登录页验证；详见第 6 节。

## 8. 参考来源

- 1Panel v2 网站概述：<https://1panel.cn/docs/v2/user_manual/websites/websites/>
- 1Panel v2 网站基本配置：<https://1panel.cn/docs/v2/user_manual/websites/website_config_basic/>
- 1Panel v2 网站操作与日志：<https://1panel.cn/docs/v2/user_manual/websites/website_config_other/>
- 1Panel v1 网站其他设置/日志：<https://www.bookstack.cn/read/1panel-1.10-zh/eaa52aebee96da17.md>
- 1Panel v1 日志说明：<https://docs.fit2cloud.com/1panel/v1/user-manual/logs/>
- 1Panel 网站监控（商业版）：<https://docs.fit2cloud.com/1panel/user_manual/xpack/website-monitor/>
