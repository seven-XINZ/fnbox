# fnbox 1.5.6 本地安装与浏览器冒烟记录（2026-12-14）

## 结论

`feat/fnbox-ai-batch` 分支的 1.5.6 网站导航对标改造已在本地隔离环境完成构建、自动化测试和桌面浏览器冒烟。

- 功能/版本提交：`478f0e2 feat(sites): complete 1Panel-style website settings`
- 本地服务：`http://127.0.0.1:18621/app/fnbox/`
- 健康检查：`{"ok":true,"version":"1.5.6"}`
- 自动化测试：`npm test` 全量 **223/223 pass、0 fail**
- UI 体检：**100/100，FAIL 0，WARN 0**
- 前端构建：Vite 构建成功，`SitesPage-BII2QXfw.js` 等产物生成。

## 本地隔离启动

```bash
cd /home/user/Doubao/chats/90371666548994/fnbox-v2

FNBOX_DEV_IDENTITY=1 \
FNBOX_ACCESS_MODE=port \
TRIM_SERVICE_PORT=18621 \
TRIM_PKGVAR=/tmp/fnbox-local-var \
TRIM_PKGETC=/tmp/fnbox-local-etc \
FNBOX_SOCKETS=/tmp/fnbox-local.sock \
npm start
```

启动日志确认：

```text
[fnbox] v1.5.6 data=/tmp/fnbox-local-var public=.../app/server/public
[fnbox] socket /tmp/fnbox-local.sock
[fnbox] http 127.0.0.1:18621/app/fnbox
```

## 自动化验证

```bash
npm test
```

结果摘要：

- TypeScript 编译与服务端打包通过。
- 前端 Vite 生产构建通过。
- UI 基础体检 100/100。
- 单元、契约和集成测试共 223 项全部通过。
- 站点 IA 契约覆盖：
  - 网站、证书、DNS 管理、模板、运行环境五个顶层入口；
  - 新建网站的反向代理、静态网站、运行环境、一键部署四类入口；
  - 网站分组创建、默认、重命名和删除；
  - 站点设置中心 14 个设置页；
  - 站点设置纯函数和受管 Nginx 片段生成。

## 浏览器冒烟

使用桌面浏览器打开 `http://127.0.0.1:18621/app/fnbox/#/sites`：

1. 站点管理页正常加载，顶部显示“网站 / 证书 / DNS 管理 / 模板 / 运行环境”五个导航。
2. 点击“创建网站”，建站向导正常打开。
3. 向导包含“反向代理 / 静态网站 / 运行环境 / 一键部署”四张类型卡片。
4. 切换到“运行环境”后，显示运行环境下拉框、容器/FastCGI 端口和运行目录字段。
5. 关闭弹窗后页面无白屏、无控制台阻断性错误。

截图：

- `docs/assets/local-sites-1.5.6-page.png`
- `docs/assets/local-sites-1.5.6-runtime-wizard.png`

## 边界说明

本地云主机没有真实 OpenResty/Docker 环境，因此本次浏览器冒烟覆盖前端 IA、向导切换和降级状态；真实站点配置读取、Nginx `nginx -t`、reload、证书绑定和备份恢复闭环在 NAS 真机只读冒烟与既有 1.5.5 真机验证基础上继续验收。1.5.6 未在本地执行真实站点写操作。
