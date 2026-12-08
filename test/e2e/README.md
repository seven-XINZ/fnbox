# 端到端层

入口：`npm run test:e2e`（当前实现为 `scripts/e2e-contract.js`）。

只通过 HTTP 完成：登录拿 CSRF → 创建 Token → Docker 查询 → 媒体根迁移 preview/apply → 文件回收站 preview/apply → 审计回读。不启动浏览器，不依赖前端。
