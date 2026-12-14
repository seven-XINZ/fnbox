# fnbox 1.5.7 本地安装与冒烟记录

> 时间：2026-12-14 15:27（Asia/Shanghai）
> 工作树：`/home/user/Doubao/chats/90371666548994/fnbox-v2`
> 分支：`feat/fnbox-ai-batch`

## 1. 构建与自动化测试

执行：

```bash
npm test
```

结果：

- TypeScript 编译通过；
- 服务端 bundle 构建通过；
- Vite 生产构建通过；
- UI 基础体检：**100/100，0 FAIL / 0 WARN**；
- Node 测试：**224/224 pass，0 fail**。

本轮新增/扩展的契约覆盖：

- 网站设置中心 18 个导航项；
- 日志筛选、行数、自动追踪、复制、下载、清空、日志开关；
- `logs-clear` 前端 API、服务端动作白名单、后端域函数；
- 负载均衡与 PHP FastCGI 纯函数；
- 网站列表分组筛选；
- 后端日志清空路径白名单与 `APPLY` 确认。

## 2. 本地隔离服务

使用独立端口和临时数据目录启动：

```bash
FNBOX_DEV_IDENTITY=1 \
FNBOX_ACCESS_MODE=port \
TRIM_SERVICE_PORT=18621 \
TRIM_PKGVAR=/tmp/fnbox-local-var \
TRIM_PKGETC=/tmp/fnbox-local-etc \
FNBOX_SOCKETS=/tmp/fnbox-local.sock \
npm start
```

健康检查：

```text
GET http://127.0.0.1:18621/app/fnbox/api/health
{"ok":true,"version":"1.5.7","uptime":11.277...}
```

服务日志：`/tmp/fnbox-local-1.5.7.log`。

## 3. 浏览器冒烟

访问：

```text
http://127.0.0.1:18621/app/fnbox/#/sites
```

观察结果：

- 页面标题为 `fnbox`，顶栏显示 `v1.5.7`；
- 左侧“运行”分组中“站点管理”可进入；
- 网站顶层导航显示：网站、证书、DNS 管理、模板、运行环境；
- “创建网站”弹窗可打开；
- 建站类型卡片显示：反向代理、静态网站、运行环境、一键部署；
- 建站表单包含主域名、HTTP 端口、网站代号、其他域名、代理地址、IPv6、分组、备注、HTTPS 证书和高级模板覆盖。

本地云主机没有 `/var/run/docker.sock`，因此站点列表显示“Docker 不可用”，无法在本地打开真实站点设置弹窗。设置中心的交互由 TypeScript/Vue 构建、224 项自动化测试和 NAS 真机只读/写回冒烟共同覆盖；NAS 部署后再执行真机日志与 `1p.xinz.fun:4443` 验证。

## 4. 本地边界

- 本地服务仅用于开发隔离，不连接 NAS 生产数据；
- 未执行 NAS 生产写操作；
- 未执行 `git push`；
- 历史未跟踪截图未加入提交。
