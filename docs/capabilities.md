# 能力探测与降级

fnbox 不假设自己拥有系统权限。启动时并发探测能力层，结果缓存并通过 `/api/v1/capabilities` 输出原因、证据和可用状态；页面与按钮按能力渲染。

| 层 | 探测方式 | 可用时 | 不可用时 |
| --- | --- | --- | --- |
| T1 官方 API | `TRIM_API_TOKEN` 存在且 apiscope socket 可连 | 平台配置、共享、授权、ACL、路径转换 | `limited`，页面展示检查方向 |
| T2 系统只读 | `/proc`、`/sys` 可读，白名单命令可执行 | CPU、内存、负载、温度、磁盘、网卡 | `limited`，数值显示“不可用” |
| T3 Docker | `/var/run/docker.sock` 可访问 | 容器、镜像、卷、网络、日志和受控操作 | `limited`，不展示演示数据 |
| T4 实验适配器 | `FNBOX_ENABLE_LEGACY=1` 或设置中开启实验能力，且 `/usr/trim` 可读 | 受控只读补充 | 默认关闭，显示 `limited` |
| T5 飞牛原生执行面 | 飞牛账号 OAuth PKCE 授权与官方 `fnos-cli` | 应用中心、Docker、文件、存储、用户、日志、网络等原生域 | 显示授权或环境原因，不伪造成功 |

## 返回结构

```json
{
  "t1": { "ok": false, "reason": "缺少 TRIM_API_TOKEN 或 apiscope socket", "detail": "..." }
}
```

## 降级原则

1. 只降级，不白屏：页面仍渲染，缺失部分给出原因、影响和下一步。
2. 不伪造：没有真实数据时显示空状态或“能力受限”，不填 mock。
3. 不越权：应用用户无权限的操作引导到飞牛原生入口或已授权 SSH 桥，不以 root 绕过。
4. 可复测：设置页“能力复测”与 `POST /api/v1/settings/probe` 可立即刷新。
5. 单域失败不拖垮全局：T5 某个原生域不可用时只影响该域，其他域和只读监控继续工作。

## T5 原生执行面

T5 按飞牛账号 OAuth PKCE 授权调用官方 `fnos-cli`。应用不直接调用未封装的系统二进制，也不以 root 绕过权限。

- 读取端点：`GET /api/v1/native/status`、`GET /api/v1/native/domains`、`GET /api/v1/native/read/{domain}`。
- 执行端点：`POST /api/v1/native/action`，必须带 CSRF；黄级动作需要 `confirm=YES`，红级动作需要 `confirm=APPLY`，并由管理员会话与审计链路约束。
- 原生动作目录、风险等级和参数以 `/api/v1/native/domains` 实时返回为准，文档不维护易过期的固定数量。
- 电源、格式化、宿主级防火墙等高危操作不在普通应用写入口开放；存储与硬盘、电源和重启当前保持只读监控。
