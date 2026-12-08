# fnbox 上架材料索引

更新日期：2026-12-08  
当前结论：**No-Go，待非 root 架构、地图审图与历史私钥整改**（应用名、签名与 Root 开关已完成）

## 文件

| 文件 | 用途 | 状态 |
| --- | --- | --- |
| `docs/app-store/上架合规审查.md` | 完整审查、P0/P1/P2 清单 | 已完成 |
| `docs/app-store/商店文案与素材.md` | 商店名、简介、长描述、截图计划 | 已完成，截图待重拍 |
| `docs/app-store/审核说明.md` | 提交给审核员的功能/权限/测试说明模板 | 已完成，测试环境待填 |
| `docs/app-store/开发者上架声明.md` | 开发者权属/隐私/安全声明模板 | 待开发者本人签署 |
| `docs/app-store/签名与提交.md` | 开发者账号、CSR、证书、fnpack、上传步骤 | 已完成并已签名 |
| `docs/app-store/平台协议与条款清单.md` | 平台协议、EULA/隐私/第三方、境内合规与 GitHub 条款 | 已完成，待开发者接受平台协议 |
| `EULA.md` | 最终用户许可协议 | 已完成 |
| `PRIVACY.md` | 隐私政策 | 已完成 |
| `THIRD_PARTY_NOTICES.md` | 第三方与开源许可清单 | 已完成 |
| `LICENSES/Apache-2.0.txt` | ip2region 数据许可全文 | 已完成 |
| `docs/SECURITY.md` | 安全策略与漏洞报告 | 已完成 |
| `scripts/verify-store-package.mjs` | 上架包结构/签名/禁止文件校验 | 已完成 |

## 剩余硬阻塞

1. 安装包仍以 `run-as: root` 启动，设置中的 Root 开关只是应用层闸门，不能替代非 root 进程架构；
2. 中国地图 SVG 缺审图号/来源；
3. 历史私钥仍在 Git 历史，证书尚未轮换。

已关闭：应用名改为 `fnbox`；x86/ARM 已用当前开发者证书签名；设置新增「Root 权限」开关，关闭后拒绝系统级命令、终端、root 目录写入、镜像变更、备份与更新。

## 当前包

- `dist/signed-1.19.4/fnbox_1.19.4_x86.fpk`
- `dist/signed-1.19.4/fnbox_1.19.4_arm.fpk`
- `dist/signed-1.19.4/SHA256SUMS-1.19.4.txt`

这些是**已用当前开发者证书签名的包**，包含 `META-INF`，可用于开发者中心上传测试；平台联网校验仍需上传后完成。签名后的包应通过：

```bash
node scripts/verify-store-package.mjs <signed.fpk> x86
node scripts/verify-store-package.mjs <signed.fpk> arm
```

## 提交顺序

1. 完成开发者证书签名，并决定是否拆分非 root Web 服务 + 窄特权 helper；
2. 关闭其余 P0：地图审图、历史私钥、原生 shim、包体、端口、截图；
3. 完成目标 fnOS 版本/架构的安装、升级、回滚、卸载实测；
4. 开发者中心创建应用、上传签名包、解析；
5. 填写商店文案、截图、审核说明；
6. 提交审核；
7. 审核通过后手动“发布上线”。
