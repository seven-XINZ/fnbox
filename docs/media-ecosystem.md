# 飞牛影视 GitHub 生态索引

FnBox 媒体中心的「飞牛影视生态」数据来自 `server/lib/media-ecosystem.js`，只做发现与入口，不下载、不执行、不自动安装。以下项目均为第三方，与飞牛官方无关；使用前请阅读各自 README、Release 说明与许可证，并自行评估内容合规、账号与数据安全。

## 推荐组合

| 场景 | 建议 | 说明 |
| --- | --- | --- |
| 手机 / TV 看飞牛影视 | FNTV + danmu_api | Android 7.0+；服务端填飞牛影视账号，弹幕服务默认 `9321` |
| Windows / macOS 桌面 | fntv-electron | MPV 硬解、多账户、302 / STRM、进度回传；也可试 AniBox 桌面端 |
| 只想增强网页端 | AniBox fpk / fnos_media_ext | AniBox 偏界面与播放体验；fnos_media_ext 偏订阅驱动、零内置源 |
| 在线搜索聚合 / 小雅 / 网盘 | fnmedia-ext | 功能最全，接管 `trim.media` socket；装前备份，卸载可还原 |
| 起播速度优先 | fnmedia-ext Turbo | 基于 fnmedia-ext v1.4.0 的优化分支；与 fnmedia-ext 二选一 |
| 刮削、NFO、媒体体检 | 撷引 xieyin | 写文件前先预览；默认 PT 保护，仍建议先做媒体库快照 |
| 飞牛影视 → Emby / Jellyfin | fnos-media-suite | 新项目、仅 x86；整理重命名并导出 NFO + 剧照 |
| 云盘 STRM / 302 | SmartStrm | 闭源免费；支持飞牛影视 302，网盘风控与限速需自行评估 |
| Telegram 自动入库 | 飞影 feiying | 需 TG 账号、代理与 AI Key；只用于合法内容 |
| 弹幕服务 | danmu_api | FNTV / AniBox 可对接；公网暴露前必须改 token 并加反代鉴权 |

## 项目清单

| 分组 | 项目 | 形态 | 核心能力 | 主要风险 |
| --- | --- | --- | --- | --- |
| 客户端与界面 | [AniBox](https://github.com/FNOSP/AniBox) | Windows 桌面 + fnOS fpk | 自绘 UI、mpv、TMDB / Bangumi / AniList、三源弹幕、片头片尾跳过 | 桌面端依赖 WebView2 / 系统 mpv；影视升级后复核 fpk |
| 客户端与界面 | [fntv-electron](https://github.com/QiaoKes/fntv-electron) | Windows / macOS / Linux | 多账户、FN Connect、MPV、302、弹幕、Anime4K | 第三方客户端；凭据存本机，注意权限 |
| 客户端与界面 | [FNTV](https://github.com/tianlmm/fnos_tv_danmu) | Android TV / 手机 / 平板 | 适配 fnmedia-ext、ExoPlayer、HLS / STRM、断点续播、弹幕 | 填影视账号；弹幕需 danmu_api |
| 在线扩展 | [fnmedia-ext](https://github.com/yujian0815/fnmedia-ext) | fnOS FPK | 原生搜索聚合、豆瓣榜单、分类片库、TVBox、多引擎、小雅 / 网盘、线路墙、播放诊断 | 接管 socket；先备份；不内置源 |
| 在线扩展 | [fnmedia-ext Turbo](https://github.com/cjm2004/fnmedia-ext-turbo) | fnOS FPK | 起播预热、按吞吐选线、搜索相关度、网盘 / 选集修复 | 第三方分支；与 fnmedia-ext 二选一 |
| 在线扩展 | [fnos_media_ext](https://github.com/deerwan/fnos_media_ext) | fnOS FPK | 零内置源、订阅驱动、固定预算、Web 配置 | 需自备订阅；合规责任自负 |
| 整理与刮削 | [撷引 xieyin](https://github.com/puermilk/xieyin) | fnOS FPK | TMDB、番号刮削、中文翻译、演员整理、媒体体检、安全清理、STRM 保护 | 写 NFO / 图片 / 移动文件；先预览 |
| 整理与刮削 | [fnos-media-suite](https://github.com/liangpangzhi/fnos-media-suite) | fnOS FPK | 整理重命名、NFO + 剧照导出、API 优先 | 新项目、仅 x86；先备份 |
| 入库 / STRM | [SmartStrm](https://github.com/Cp0204/SmartStrm) | Docker / fnOS 应用 | 云盘 STRM、302 直链、同步删除、转存联动 | 闭源；网盘风控 / 限速 |
| 入库 / STRM | [飞影 feiying](https://github.com/hlyylly/feiying) | fpk / Docker / 桌面 / Android | Telegram 多源发现、AI 匹配、缓存流播、自动追更 | 需 TG / 代理 / AI Key；版权合规 |
| 配套服务 | [danmu_api](https://github.com/huangxd-/danmu_api) | Docker / Node | 弹弹play 兼容接口、多平台弹幕聚合、默认 9321 | 默认 token 仅内网；公网必须改 token |

## 冲突与顺序

1. `fnmedia-ext`、`fnmedia-ext Turbo`、`fnos_media_ext` 都会增强或接管飞牛影视入口，**同类只选一个**，不要同时安装。
2. 在线扩展与 AniBox fpk 是否可共存，以各自 README 的兼容说明为准；升级飞牛影视后先验证入口与播放。
3. 刮削 / 整理类项目会写 NFO、图片或移动文件，先在测试目录预览；PT 站点资源默认保留做种保护。
4. STRM / 302 与自动入库涉及网盘、Telegram 或第三方资源，只处理自己有权访问的内容，并遵守所在地法律与平台条款。
5. 所有项目均不随 FnBox 安装包分发；FnBox 不提供源、不代下资源、不绕过授权。
