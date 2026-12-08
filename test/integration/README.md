# 集成层

入口：`npm run test:integration`（当前实现为 `scripts/selftest.mjs`）。

在临时目录启动真实 fnbox 服务，使用临时数据目录与授权根，不接触 NAS 生产配置。覆盖 200+ 断言：路由、RBAC、文件回收站、Docker 只读、Procedure、任务、SSE、Root 开关。
