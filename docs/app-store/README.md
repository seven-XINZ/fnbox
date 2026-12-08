# FnBox 上架材料索引

更新日期：2026-12-08  
当前结论：**No-Go，待签名与架构/商标整改**

## 文件

| 文件 | 用途 | 状态 |
| --- | --- | --- |
| `docs/app-store/上架合规审查.md` | 完整审查、P0/P1/P2 清单 | 已完成 |
| `docs/app-store/商店文案与素材.md` | 商店名、简介、长描述、截图计划 | 已完成，截图待重拍 |
| `docs/app-store/审核说明.md` | 提交给审核员的功能/权限/测试说明模板 | 已完成，测试环境待填 |
| `docs/app-store/开发者上架声明.md` | 开发者权属/隐私/安全声明模板 | 待开发者本人签署 |
| `docs/app-store/签名与提交.md` | 开发者账号、CSR、证书、fnpack、上传步骤 | 已完成，待执行 |
| `EULA.md` | 最终用户许可协议 | 已完成 |
| `PRIVACY.md` | 隐私政策 | 已完成 |
| `THIRD_PARTY_NOTICES.md` | 第三方与开源许可清单 | 已完成 |
| `LICENSES/Apache-2.0.txt` | ip2region 数据许可全文 | 已完成 |
| `docs/SECURITY.md` | 安全策略与漏洞报告 | 已完成 |
| `scripts/verify-store-package.mjs` | 上架包结构/签名/禁止文件校验 | 已完成 |

## 三个硬阻塞

1. 包未用当前开发者证书签名；
2. 整套 Web/API/终端长期 root；
3. 应用名“飞牛管家”含“飞牛”商标。

## 当前包

- `dist/fnbox_1.19.0_x86.fpk`
- `dist/fnbox_1.19.0_arm.fpk`
- `dist/SHA256SUMS-1.19.0.txt`

这些是**未签名本地安装包**，不能提交商店。签名后的包应通过：

```bash
node scripts/verify-store-package.mjs <signed.fpk> x86
node scripts/verify-store-package.mjs <signed.fpk> arm
```

## 提交顺序

1. 关闭 P0：签名、root 方案、商标、地图、私钥、包体、端口、截图；
2. 完成目标 fnOS 版本/架构的安装、升级、回滚、卸载实测；
3. 开发者中心创建应用、上传签名包、解析；
4. 填写商店文案、截图、审核说明；
5. 提交审核；
6. 审核通过后手动“发布上线”。
