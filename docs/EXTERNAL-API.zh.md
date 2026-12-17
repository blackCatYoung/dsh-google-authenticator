# 对外接口文档（External API v1）

`dsh-google-authenticator` 插件提供一条**只读 HTTP 接口**，供本机脚本、其他应用或系统实时获取两步验证码（TOTP），无需浏览器会话。

- 文档版本：对应插件 v0.3.0 起新增的外部接口。
- 实现位置：`lib/external.js`（路由与令牌），`index.js`（注册）。

## 1. 基本信息

| 项目 | 说明 |
| --- | --- |
| Base URL | `http://<DSH地址>/dsh-google-authenticator/v1`（本机默认 `http://127.0.0.1:3080/dsh-google-authenticator/v1`） |
| 方法 | 仅 `GET`（只读；录入 / 删除账号、显示密钥仍只能通过面板或 `authenticator` 工具完成） |
| 鉴权 | 请求头 `Authorization: Bearer <token>` |
| 响应格式 | JSON（UTF-8），所有响应带 `Cache-Control: no-store` |
| 账号引用 | 账号 id、标签（label）或唯一 id 前缀，大小写不敏感；中文标签可直接使用（URL 中需编码） |

## 2. 获取 API Token

Token 只能通过 DSH 会话里的 `authenticator` 工具铸造（对智能体说"给外部接口生成一个 API token"即可）：

| 工具动作 | 参数 | 效果 |
| --- | --- | --- |
| `api-token-add` | `name`（可选，默认 `default`） | 铸造新 token。**明文 `ga_` + 64 位十六进制（256 位随机数）只在这次调用的结果里出现一次**，请立即保存 |
| `api-token-list` | — | 列出全部 token 的 id、名称、创建时间、最近使用时间（不含任何密钥材料） |
| `api-token-remove` | `account` 或 `name`（token 的 id / 名称 / 唯一 id 前缀） | 吊销 token，**下一个请求立即失效** |

安全设计：

- 插件只保存 token 的 **SHA-256 哈希**（凭据记录 `dsh-google-authenticator/api-<id>`），存储中不存在可用明文；token 丢失只能吊销后重铸。
- 最多同时保存 **20** 个 token。
- 每次成功鉴权会更新该 token 的 `lastUsedAt`（尽力而为，不影响请求）。
- token 名称不能与账号 id 命名空间冲突（以 `acct-` 开头的名称会被拒绝）。
- 持有 token 即可读取全部账号的实时验证码，请按密码级别保管；不要写入代码仓库。

## 3. 端点

所有成功响应统一信封：

```json
{ "ok": true, "value": { ... } }
```

### 3.1 GET /accounts — 账号列表（不含验证码）

```
GET /dsh-google-authenticator/v1/accounts
```

`value`：

```json
{
  "accounts": [
    { "id": "github", "label": "GitHub", "issuer": "Example", "algorithm": "SHA1", "digits": 6, "period": 30 }
  ]
}
```

字段：`id`、`algorithm`、`digits`、`period` 必有；`label`、`issuer` 仅在录入时提供过才出现。**任何端点都不会返回账号密钥。**

### 3.2 GET /codes — 全部账号 + 实时验证码

```
GET /dsh-google-authenticator/v1/codes
```

`value`：`{ "accounts": [ { ...账号字段, "code": "123456", "remaining": 17 } ] }`

- `code`：此刻有效的验证码（字符串，保留前导零）。
- `remaining`：本步剩余秒数（≤ `period`）。**建议在 `remaining` 很小（如 < 3 秒）时重新请求**，避免用到即将过期的码。

### 3.3 GET /codes/{account} — 单账号实时验证码

```
GET /dsh-google-authenticator/v1/codes/github
GET /dsh-google-authenticator/v1/codes/%E4%BE%8B%E5%AD%90   （中文标签"例子"需 URL 编码）
```

`value`：

```json
{
  "account": { "id": "github", "label": "GitHub", "algorithm": "SHA1", "digits": 6, "period": 30 },
  "code": "123456",
  "remaining": 17
}
```

账号不存在或有歧义时返回 `400`，`error.message` 说明原因（如 `no TOTP account matches "xxx"`）。

### 3.4 GET /verify — 校验一个验证码

```
GET /dsh-google-authenticator/v1/verify?account=github&code=123456
```

`value`：

```json
{ "account": { ... }, "valid": true, "drift": 0, "remaining": 17 }
```

- 验证码正确：HTTP `200`，`valid: true`，`drift` 为命中的时间步偏移（0 = 当前步；受插件配置 `driftWindow` 限制，默认 ±1 步）。
- 验证码错误：HTTP 仍是 `200`，`valid: false`（无 `drift` 字段）。**判断结果请看 `valid`，不要只看状态码。**
- 缺少 `account` 或 `code` 查询参数：`400`。
- 校验前会去掉验证码中的空格和连字符，所以 `123 456` 也可接受。

## 4. 错误响应

统一信封：

```json
{ "ok": false, "error": { "code": "unauthorized", "message": "unknown or revoked API token" } }
```

| HTTP 状态 | `error.code` | 触发条件 |
| --- | --- | --- |
| `401` | `unauthorized` | 缺失 / 格式错误的 `Authorization` 头；token 未知或已吊销 |
| `405` | `method-error` | 使用了非 GET 方法（接口只读） |
| `404` | `no-such-endpoint` | 路径不存在（包括直接访问 `/v1` 根路径） |
| `400` | `request-error` | 账号不存在 / 引用有歧义、缺少查询参数等业务错误 |

注意：**鉴权先于其他检查**——token 无效时，即使路径或方法错误也返回 `401`。

## 5. 调用示例

### curl

```sh
TOKEN="ga_xxxxxxxx..."   # api-token-add 返回的明文

curl -s -H "Authorization: Bearer $TOKEN" \
  http://127.0.0.1:3080/dsh-google-authenticator/v1/codes/github
```

### PowerShell

```powershell
$headers = @{ Authorization = "Bearer $env:GA_TOKEN" }
$r = Invoke-RestMethod -Headers $headers `
  -Uri 'http://127.0.0.1:3080/dsh-google-authenticator/v1/codes/github'
$r.value.code        # 例如 "123456"
$r.value.remaining   # 剩余秒数
```

### Python

```python
import os, requests

BASE = "http://127.0.0.1:3080/dsh-google-authenticator/v1"
s = requests.Session()
s.headers["Authorization"] = f"Bearer {os.environ['GA_TOKEN']}"

r = s.get(f"{BASE}/codes/github").json()
assert r["ok"], r["error"]
print(r["value"]["code"], "剩余", r["value"]["remaining"], "秒")
```

### Node.js

```js
const res = await fetch(
  'http://127.0.0.1:3080/dsh-google-authenticator/v1/codes/github',
  { headers: { Authorization: `Bearer ${process.env.GA_TOKEN}` } },
)
const { ok, value, error } = await res.json()
if (!ok) throw new Error(`${error.code}: ${error.message}`)
console.log(value.code, value.remaining)
```

## 6. 安全边界与限制

- **账号密钥（base32 secret）永不出现在本接口的任何响应中**；显示密钥只能用面板"显示密钥"或工具的 `secret` / `uri` 动作。
- 接口只读：无法通过它录入、修改、删除账号或管理 token。
- token 校验使用恒定时间比较（防时序侧信道）；吊销即时生效，无缓存宽限期。
- 接口默认只监听 DSH Web 服务地址（本机回环）。**不要把它直接暴露到公网**；如确需远程访问，请置于带 TLS 的反向代理之后，并自行加访问控制。
- 与面板接口（`/dsh-google-authenticator/api`，浏览器凭据围栏）完全隔离，两者鉴权互不通用。

## 7. 快速上手（三步）

1. 在 DSH 会话中对智能体说："用 authenticator 工具执行 api-token-add，name 填 my-script"，保存返回的 `ga_...` 明文。
2. 确认账号已录入（面板或工具 `add`）。
3. 带上 `Authorization: Bearer ga_...` 请求 `GET /dsh-google-authenticator/v1/codes/<账号>`，取 `value.code`。
