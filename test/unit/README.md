# 单元测试

运行：`npm run test:unit`

覆盖纯函数与不依赖 NAS/网络的策略：角色权限、Token 生命周期、Procedure 注册表、prune idSetHash。禁止在单元测试里启动真实 Docker、SSH 或写系统目录。
