# 飞牛影视（trim.media）登录与鉴权逻辑

整理日期：2026-12-06（2026-12-07 纠错；2026-12-08 更新代码状态）

> **实测纠错（本机 `192.168.3.20`）**：按本文授权码流程拿到 `/signin` 的 `code` 后，影视 `/v/api/v1/auth` 及 `/oauthapi/token`、`/oauthapi/third-part/token` 均返回 `11002 authentication failed` 或 `11001 invalid request`；`/oauthapi/userinfo` 实际只接受 POST，GET 返回 404；原生影视配置里的 `nas_oauth.url` 为无效的 `://`。因此 FnBox **不再把 OAuth 扫码/授权码作为主登录入口**，改为「NAS 账号 + NAS 密码」走 fnOS 本机账号校验（`POST /api/login {kind:'fnos'}`），成功后签发 FnBox 自己的 HttpOnly 会话。本文保留仅作协议资料，不能据此宣称“一键扫码登录可用”。
>
> **2026-12-08 代码更正（1.19.6）**：真机 `/usr/trim/bin/check_token` 因 `libntoken.so` C++ ABI 不匹配报 `undefined symbol: _Z15tokensrv_query2PvPhPjPmPc`，浏览器已有飞牛会话无法换登录态。新增 `libntoken.tokensrv_query2` 的 Python ctypes 兜底，返回 `uid/is_admin/username`；令牌只走 stdin，不落盘。真机 44 字节 token 验证通过。

> **2026-12-08 代码更正（1.19.5）**：登录地址改为端口感知并优先使用浏览器 `origin`。经反向代理或 HTTPS 访问时复用当前 `https://域名`，不再拼 `:5666`；只有直接访问 fnbox `8621` 端口才回落同主机 fnOS `5666`。飞牛桌面会话失效后会清除 `nasSession` 并自动改为打开 fnOS 登录页。真机 API 验证：`www.xinz.fun` + `https` → `https://www.xinz.fun/`；`192.168.3.20:8621` → `http://192.168.3.20:5666/`。

> **2026-12-08 代码更正（1.19.4）**：已移除代码中复用影视 `client_id/secret` 的默认值。此前 `/signin` 弹窗会显示“飞牛影视 正在请求…”，属于身份冒充。现在配置 fnbox 自己的 `FNBOX_FNOS_CLIENT_ID` 后启用与影视同形的 `/signin` + PKCE + 一次性 code 流程；`FNBOX_FNOS_CLIENT_SECRET` 可选，仅兼容机密客户端。未配置 `client_id` 时不伪造授权弹窗，改为打开 fnOS 自己的登录页，登录后共享同主机 Cookie 自动进入；NAS 账号密码仅作降级。
适用范围：fnOS 自带「影视」应用，Web 地址为 `http://<NAS>:5666/v`，API 前缀 `/v/api/v1`。

> 说明：影视服务端闭源，本文的协议来自官方帮助文档 + 两个公开第三方客户端（FNTV、FlyNarwhal）的实际实现与抓包结论。字段名按现有实现记录，官方升级后可能变化，接入前先按第 8 节自测。

---

## 1. 两套账号，两条登录路径

影视有独立的用户表，NAS 账号只相当于 OAuth 身份源：

| 入口 | 实际校验 | 结果 |
| --- | --- | --- |
| 使用 NAS 账号登录 | fnOS 登录会话 + 用户点“授权” | 影视拿到一次性 code，换自己的 token |
| 使用其他账号登录 | 影视本地用户名/密码 | 影视直接发 token |

因此“使用 NAS 账号登录”不会把 NAS 密码交给影视，也不会在影视库里比对 NAS 密码；它走的是授权码流程。

---

## 2. NAS 账号登录（授权码流程）

### 2.1 时序

```
浏览器/客户端                影视后端                 fnOS
     |  GET /v/api/v1/sys/config  |                      |
     |-------------------------->|                      |
     |  { nas_oauth: {app_id,url} }                      |
     |<--------------------------|                      |
     |  GET {url}/signin?client_id=...&redirect_uri=...  |
     |----------------------------------------------->  |
     |                    用户登录 NAS / 确认授权          |
     |  POST /oauthapi/authorize（fnOS 内部）             |
     |  返回 data.code                                   |
     |<-----------------------------------------------  |
     |  POST /v/api/v1/auth {source:"Trim-NAS", code}     |
     |-------------------------->|                      |
     |  { data: { token } }      |                      |
     |<--------------------------|                      |
```

### 2.2 第一步：发现授权参数

```http
GET /v/api/v1/sys/config
Authx: nonce=...&timestamp=...&sign=...
Cookie: mode=relay
```

响应（只列关键字段）：

```json
{
  "code": 0,
  "data": {
    "nas_oauth": {
      "app_id": "由本机 fnOS 分配的客户端 ID",
      "url": "http://192.168.1.10:5666"
    }
  }
}
```

- `app_id` 每台 NAS、每个应用不同，不能硬编码，也不能拿影视的 ID 给别的应用用。
- `url` 可能是 `://` 或空，此时用当前访问的 origin 兜底。
- 该接口要求 `Authx` 签名；浏览器里直接 `fetch` 不带签名会被拒（`invalid sign`）。

### 2.3 第二步：打开 fnOS 授权页

```text
{url}/signin?client_id={app_id}&redirect_uri={url}/v/oauth/result
```

- 用户在 fnOS 页面登录（含 2FA），确认授权。
- fnOS 回调 `/v/oauth/result`，或前端从 `/oauthapi/authorize` 的响应里取 `data.code`。
- code 是一次性、短时效的，拿到后立刻换 token。
- `redirect_uri` 必须与 `app_id` 注册值一致，所以第三方应用无法复用影视的 `app_id`。

### 2.4 第三步：code 换 token

```http
POST /v/api/v1/auth
Content-Type: application/json
Authx: ...
Cookie: mode=relay

{"source":"Trim-NAS","code":"上一步拿到的 code"}
```

成功：

```json
{"code":0,"msg":"","data":{"token":"..."}}
```

失败时 `code != 0`，`msg` 为原因（code 过期、已使用、app_id 不匹配等）。

### 2.5 第四步：后续请求怎么带身份

两种等价载体，按客户端类型选一种：

```http
Authorization: <token>          # 原始 token，不加 Bearer
```

或 Web 端 Cookie：

```http
Cookie: Trim-MC-token=<token>; mode=relay
```

同时保留通用头：

```http
Authx: nonce=...&timestamp=...&sign=...
x-trim-client: web
x-trim-client-version: 608
```

`/v/api/v1/user/info` 可直接验证 token 是否有效，返回 `guid`、`username`、`is_admin`（0/1）。

---

## 3. 影视独立账号登录

“使用其他账号登录”走这条，与 NAS 无关：

```http
POST /v/api/v1/login
Content-Type: application/json
Authx: ...

{"app_name":"trimemedia-web","username":"...","password":"..."}
```

- 返回同样是 `data.token`。
- `nonce` 字段部分客户端会带一个 6 位随机数，属于客户端行为，非必填。
- 密码是明文 JSON 字段，必须走 HTTPS 或可信内网；不要在公网 HTTP 下使用。

---

## 4. 请求签名 Authx

所有 `/v/api/v1/*` 请求都带这层“客户端签名”，它证明请求来自受信客户端，不证明用户身份；用户身份仍靠 token。

### 4.1 算法

```text
dataMd5 = MD5(body 的原始 JSON 字符串)
        = MD5(按 key 排序后的 "k=v&k=v")   # 无 body 但有 query 时
        = MD5("")                          # 都没有

sign = MD5(API_KEY + "_" + url + "_" + nonce + "_" + timestamp + "_" + dataMd5 + "_" + API_SECRET)

Authx = "nonce=" + nonce + "&timestamp=" + timestamp + "&sign=" + sign
```

- `url` 是**路径**，如 `/v/api/v1/login`，不含 scheme/host/query。
- `timestamp` 是毫秒时间戳；`nonce` 为随机数（FNTV 用 6 位，FlyNarwhal 用 100000–999999）。
- `body` 必须与实际发送的字节一致；JSON 空格/字段顺序变化都会导致签名不符。
- 常量是客户端内置的公开值：

```text
API_KEY    = NDzZTVxnRKP8Z0jXg1VAMonaG8akvh
API_SECRET = 16CCEB3D-AB42-077D-36A1-F355324E4237
```

### 4.2 Python 实现

```python
import hashlib, json, random, time

API_KEY = "NDzZTVxnRKP8Z0jXg1VAMonaG8akvh"
API_SECRET = "16CCEB3D-AB42-077D-36A1-F355324E4237"

def md5(s: str) -> str:
    return hashlib.md5(s.encode("utf-8")).hexdigest()

def authx(path: str, body=None, query: dict | None = None) -> str:
    if body is not None:
        data_md5 = md5(json.dumps(body, ensure_ascii=False, separators=(",", ":")))
    elif query:
        data_md5 = md5("&".join(f"{k}={query[k]}" for k in sorted(query)))
    else:
        data_md5 = md5("")
    nonce = str(random.randint(100000, 999999))
    ts = str(int(time.time() * 1000))
    sign = md5(f"{API_KEY}_{path}_{nonce}_{ts}_{data_md5}_{API_SECRET}")
    return f"nonce={nonce}&timestamp={ts}&sign={sign}"
```

> 发送 body 时要用与计算 `data_md5` 时完全相同的序列化结果（建议先 `json.dumps(..., separators=(",",":"))` 再原样发送字节）。

---

## 5. 账号与权限判定

- **管理员**：影视初始化时，只有 NAS 管理员能完成首次授权并创建影视管理员；该影视管理员与这个 NAS 账号绑定。
- **普通 NAS 用户**：首次进入影视会自动建号/绑定，默认**没有任何媒体库权限**，首页会提示“无可访问的媒体库”。
- **默认权限**：影视管理员在 `设置 > 影视服务器 > 用户 > 新用户默认权限设置` 里指定；新用户首次登录按该范围授权，之后可单独调整。
- **独立账号**：与 NAS 用户互不关联，适合只给影视、不给 NAS 权限的家人朋友。
- `user/info.is_admin` 是影视侧管理员标志，不等于 fnOS 的 admin 字段；两套体系要分别判断。

参考：飞牛官方《如何为家人朋友开通影视账号》与《如何安装飞牛影视和创建媒体库》。

---

## 6. 常见失败与排查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `{"code":5000,"msg":"invalid sign"}` | Authx 缺失/路径或 body 不一致/时间偏差大 | 按第 4 节逐请求重算，body 原样发送 |
| 返回 HTML 登录页而不是 JSON | 未建立 NAS 会话，或走了 FN Connect 网关 | 先登录 NAS；加 `Cookie: mode=relay`；有访问码时先过网关 |
| `/sys/config` 里 `nas_oauth` 为空 | 影视未初始化，或版本不支持 | 先用 NAS 管理员完成影视初始化 |
| 换 token 返回 code 过期 | code 一次性且短时效 | 拿到后立即换，不要缓存 code |
| 后续接口 401/未登录 | token 失效、被新登录顶掉 | 重新走授权，或改用影视账号登录 |
| 登录成功但“无可访问的媒体库” | 新用户默认权限为空 | 影视管理员设置默认媒体库范围 |

---

## 7. 对 FnBox 的接入建议

### 7.1 只做身份与权限（推荐，当前方案）

继续用 `server/lib/fnosmgr.js` 的 `loginAs()`：拿 NAS 用户名密码调 fnOS 原生接口，`admin` 判管理员、其余只读。它不依赖影视，也不会因为影视升级失效。

### 7.2 要做影视数据（媒体库、最近播放、播放进度）

不要在浏览器里复用影视 token，原因：token 等同影视账号，暴露给前端等于把账号交出去。建议：

1. 设置页新增“影视连接”：填 NAS 地址、端口 5666。
2. 管理员在浏览器登录影视后，从 Cookie 里取 `Trim-MC-token`，粘贴到 FnBox。
3. FnBox 服务端用该 token 调 `/v/api/v1/user/info` 验证，通过后加密存盘（600），只做服务端代理。
4. 先做只读页面：服务器信息、媒体库列表与数量、最近播放、继续观看；写操作（删除、改权限）后置。

### 7.3 不要在 FnBox 里伪造影视 SSO 页

- 影视的 `app_id` 与 `redirect_uri` 绑定，借不来。
- fnOS 没有公开“注册第三方 OAuth 客户端”的入口；`/oauthapi/authorize` 是 fnOS 页面内部调用，不属于稳定公开 API。
- 1.19.2 已移除硬编码的影视 `client_id/secret`，未配置自有客户端时 `/api/login/nas/start` 返回 501 `OAUTH_NOT_CONFIGURED`。
- 若未来 fnOS 开放应用注册，再配置 `FNBOX_FNOS_CLIENT_ID` / `FNBOX_FNOS_CLIENT_SECRET` 改用标准授权码流程。

---

## 8. 自测步骤

1. 浏览器打开 `http://<NAS>:5666/v`，登录页选“使用 NAS 账号登录”，完成授权。
2. DevTools 过滤 `oauthapi/authorize` 与 `/v/api/v1/auth`，确认拿到 code 和 token。
3. 命令行验证 token：

```bash
curl -s http://<NAS>:5666/v/api/v1/user/info \
  -H "Authorization: <token>" \
  -H "Authx: <按第4节计算>" \
  -H "x-trim-client: web" \
  -H "x-trim-client-version: 608"
```

4. 返回 `code:0` 且 `data.username` 与登录的 NAS 用户一致，说明链路正常。
5. 再用普通 NAS 用户重复一次，确认 `is_admin:0`，且媒体库为空，验证权限分层符合预期。

---

## 9. 常用端点（只读优先）

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/v/api/v1/sys/config` | 服务器配置、`nas_oauth` |
| GET | `/v/api/v1/sys/version` | 影视版本 |
| POST | `/v/api/v1/login` | 影视独立账号登录 |
| POST | `/v/api/v1/auth` | NAS 授权 code 换 token |
| POST | `/v/api/v1/logout` | 注销 |
| GET | `/v/api/v1/user/info` | 当前用户、`is_admin` |
| GET | `/v/api/v1/mediadb/list` | 媒体库列表 |
| GET | `/v/api/v1/mediadb/sum` | 媒体库数量汇总 |
| POST | `/v/api/v1/item/list` | 条目列表（分页/筛选） |
| GET | `/v/api/v1/episode/list/{id}` | 剧集列表 |
| GET | `/v/api/v1/season/list/{id}` | 季列表 |
| POST | `/v/api/v1/play/info` | 播放信息 |
| POST | `/v/api/v1/play/play` | 取播放地址 |
| POST | `/v/api/v1/play/record` | 上报播放进度 |
| GET | `/v/api/v1/play/list` | 最近播放/继续观看 |
| GET | `/v/api/v1/search/list?q=` | 搜索 |

---

## 10. 参考来源

- 飞牛官方：如何为家人朋友开通影视账号 — https://help.fnnas.com/articles/v1/media/create_users
- 飞牛官方：如何安装飞牛影视和创建媒体库 — https://help.fnnas.com/articles/v1/media/media_install
- FNTV（Android 客户端）：`FnApiService.java`、`FnIdLoginHelper.java`、`AuthInterceptor.java`、`FnAuthUtils.java` — https://github.com/tianlmm/fnos_tv_danmu
- FlyNarwhal（Flutter 客户端）：`login_screen.dart`、`login_view_model.dart`、`fly_narwhal_auth_helper.dart` — https://github.com/FNOSP/FlyNarwhal
- fnmedia-ext（影视扩展，可参考 `/v` 代理与路径结构） — https://github.com/yujian0815/fnmedia-ext
