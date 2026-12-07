# 贡献指南

## 开发

```bash
npm run check
npm run arch
npm test
npm run release
```

要求 Node ≥ 18，零第三方运行时依赖；前端只用原生 ES Module，不引入 CDN。

## 提交

- 一个 PR 只做一件事，说明动机、行为和验证方式。
- 新增接口必须补 `scripts/selftest.mjs` 断言；新增前端页面必须进 `web/app.js` 的 `PAGES`。
- 跨层依赖必须先读 [`docs/architecture-contract.md`](docs/architecture-contract.md)，并让 `npm run arch` 通过。
- 功能建议先看 [`ROADMAP.md`](ROADMAP.md)；安全披露不要开公开 issue，见 [`SECURITY.md`](SECURITY.md)。
- 不提交 token、密码、真实内网地址、`dist/` 产物。
- 媒体服务器只接受官方/开源镜像；不接受破解、授权绕过或来源不明的镜像。

## 发布

打 `v*` tag 触发 `.github/workflows/release.yml`，自动构建 x86 / ARM、校验 fpk 结构、生成 SHA256 并创建 Release。
