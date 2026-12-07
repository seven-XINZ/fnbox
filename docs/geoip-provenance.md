# 归属地溯源与抽检

## 数据来源

- 上游：`lionsoul2014/ip2region` IPv4 源数据，Apache-2.0。
- 本仓库文件：`docs/fnbox-regions.csv`，表头 `start,end,country,province,lat,lon`，123,697 个闭区间段，UTF-8。
- 版本：上游数据未在 CSV 中嵌入版本号，按文件 **SHA-256** 固定；当前为 `fbece087d5f49255c6ea919889bf073fe9e4f02e873eecd99a215d9910c9065c`（见 `docs/geoip-sample-report.json`）。
- 转换：仅做格式转换与省级归并；中国保留省级全称，海外按 `/16` 取主要国家与中心点。没有在线查询、没有外部 IP 定位 API。

## 更新频率

- FnBox 不内置下载/自动更新器，不在后台请求上游。归属地库由管理员手动上传 CSV 到 `data/map/regions.csv`，上传即热加载并重放一次历史日志。
- 建议更新频率：上游大版本或发现明显误判时手动替换；不需要按月轮换。替换前保留旧 CSV 与 SHA-256，便于回退。
- 版本记录：每次替换后在部署侧记录文件名、行数、SHA-256、抽检时间和准确率。

## 许可与再分发

- 上游 Apache-2.0；再分发时保留来源与许可说明，不把数据冒充为 FnBox 自有数据。
- `docs/fnbox-regions.csv` 不打包进 `.fpk`；安装包只带转换/读取代码。用户上传后数据留在本机 `data/map/`。
- CSV 不含用户访问日志；上传文件只包含 IP 段与地理字段，不包含任何账号、IP 命中或审计记录。

## 掩码与隐私

| 场景 | 处理 |
| --- | --- |
| 入库/聚合 | 原始 IP 只在内存 12 分钟窗口；对外命中列表统一掩码 `/24`（`1.2.3.4 → 1.2.3.0/24`） |
| viewer | 只返回地区聚合，不看命中列表与诊断钻取 |
| operator/admin | 命中列表返回掩码 IP；诊断快照只带站点、URI Top10、审计引用 |
| admin 导出 | 需 `confirm=EXPORT` 二次确认，写 `danger` 审计；导出仍是原始 IP CSV，默认不提供 |
| 告警快照 | 只存 `sites/topUris/auditRefs/geo`，不存原始 IP |

## 抽检方法与报告

`scripts/geoip-sample.js` 从源 CSV 确定性抽取 200 个 IP（LCG，种子取文件 SHA-256 前 8 位），要求 `createGeo().lookup()` 返回的段、国家、省份与源行完全一致：

```bash
node scripts/geoip-sample.js
```

输出 `docs/geoip-sample-report.json`。当前结果：**200/200，准确率 100.00%，阈值 99.5%，confidence=high**。

抽检验证的是“解析/二分索引/查询结果与源数据一致”，不是对第三方地理事实的独立复核；源数据本身的国家/省精度边界仍受上游限制。需要独立复核时，用另一份许可兼容的参考库抽样比对，并在报告中注明来源。

## 低置信度联动

- 抽检准确率低于阈值（默认 `< 99.5%`）时，脚本输出 `confidence:"low"`，可用 `--confidence-out` 写入应用数据目录：

```bash
node scripts/geoip-sample.js \
  --csv /vol1/@appdata/fnbox/map/regions.csv \
  --confidence-out /vol1/@appdata/fnbox/map/geo-confidence.json
```

- `server/lib/map/diagnose.js` 读取该文件：样本 ≥200 且准确率低于阈值时，诊断结果 `geoConfidence=low`。
- 告警诊断快照在低置信度时给 `sites[].confidence="low"` 与 `geo.confidence="low"`，提醒使用者不要把地域字段当作精确结论；不阻断告警落库。

## 不做什么

- 不实现自动更新器、不后台抓取上游、不请求在线 GeoIP API。
- 不支持 `.xdb/.mmdb` 静默降级；需要先转 CSV。
- 不承诺城市级精度；中国为省级，海外为国家/中心点。
