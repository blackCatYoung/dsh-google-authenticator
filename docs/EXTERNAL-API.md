# External API (v1)

`dsh-google-authenticator` exposes a **read-only HTTP API** so local scripts, other applications, or systems can fetch live two-step verification codes (TOTP) without a browser session.

- Applies to the external API added in plugin v0.3.0.
- Implementation: `lib/external.js` (route and tokens), registered in `index.js`.
- 中文版：[EXTERNAL-API.zh.md](EXTERNAL-API.zh.md)

## 1. Basics

| Item | Value |
| --- | --- |
| Base URL | `http://<dsh-host>/dsh-google-authenticator/v1` (locally `http://127.0.0.1:3080/dsh-google-authenticator/v1`) |
| Method | `GET` only (read-only; enrolling/removing accounts and revealing secrets stay on the panel and the `authenticator` tool) |
| Auth | `Authorization: Bearer <token>` header |
| Responses | JSON (UTF-8), always `Cache-Control: no-store` |
| Account reference | account id, label, or unique id prefix, case-insensitive; non-ASCII labels work when URL-encoded |

## 2. Minting an API token

Tokens are minted only through the `authenticator` tool inside a DSH session (ask the agent to "mint an API token for the external API"):

| Tool action | Parameters | Effect |
| --- | --- | --- |
| `api-token-add` | `name` (optional, default `default`) | Mint a token. **The plaintext `ga_` + 64 hex chars (256 random bits) is returned exactly once** — save it immediately |
| `api-token-list` | — | List every token's id, name, creation time, last-used time (no secret material) |
| `api-token-remove` | `account` or `name` (token id / name / unique id prefix) | Revoke a token; **the next request presenting it is refused** |

Security design:

- Only the token's **SHA-256 hash** is stored (credential record `dsh-google-authenticator/api-<id>`); the store never holds a usable plaintext. A lost token must be revoked and re-minted.
- At most **20** tokens at a time.
- Each successful authentication updates the token's `lastUsedAt` (best-effort; a failed write never fails the request).
- Token names must not collide with the account-id namespace (names producing an `acct-` id are rejected).
- A token grants live codes for every account: treat it like a password and keep it out of repositories.

## 3. Endpoints

Every success uses the same envelope:

```json
{ "ok": true, "value": { ... } }
```

### 3.1 GET /accounts — account list (no codes)

`value`:

```json
{
  "accounts": [
    { "id": "github", "label": "GitHub", "issuer": "Example", "algorithm": "SHA1", "digits": 6, "period": 30 }
  ]
}
```

`id`, `algorithm`, `digits`, `period` are always present; `label` and `issuer` appear only when enrolled with one. **No endpoint ever returns an account secret.**

### 3.2 GET /codes — every account with its live code

`value`: `{ "accounts": [ { ...account fields, "code": "123456", "remaining": 17 } ] }`

- `code`: the code valid right now (string, leading zeros preserved).
- `remaining`: seconds left in the current step (≤ `period`). Re-request when `remaining` is small (e.g. < 3 s) to avoid using an about-to-expire code.

### 3.3 GET /codes/{account} — one account's live code

```
GET /dsh-google-authenticator/v1/codes/github
```

`value`:

```json
{
  "account": { "id": "github", "label": "GitHub", "algorithm": "SHA1", "digits": 6, "period": 30 },
  "code": "123456",
  "remaining": 17
}
```

An unknown or ambiguous account reference answers `400` with an explanatory `error.message` (e.g. `no TOTP account matches "xxx"`).

### 3.4 GET /verify — check a code

```
GET /dsh-google-authenticator/v1/verify?account=github&code=123456
```

`value`:

```json
{ "account": { ... }, "valid": true, "drift": 0, "remaining": 17 }
```

- Correct code: HTTP `200`, `valid: true`, `drift` is the matched step offset (0 = current step; bounded by the plugin's `driftWindow`, default ±1 step).
- Wrong code: still HTTP `200` with `valid: false` (no `drift`). **Judge by `valid`, not by the status code.**
- Missing `account` or `code` query parameter: `400`.
- Spaces and hyphens are stripped from the candidate, so `123 456` is accepted.

## 4. Errors

Envelope:

```json
{ "ok": false, "error": { "code": "unauthorized", "message": "unknown or revoked API token" } }
```

| HTTP status | `error.code` | When |
| --- | --- | --- |
| `401` | `unauthorized` | missing/malformed `Authorization` header; unknown or revoked token |
| `405` | `method-error` | any non-GET method (the API is read-only) |
| `404` | `no-such-endpoint` | unknown path (including the bare `/v1` root) |
| `400` | `request-error` | unknown/ambiguous account, missing query parameters, other request errors |

Authentication runs **before** every other check: an invalid token answers `401` even when the path or method is also wrong.

## 5. Examples

### curl

```sh
TOKEN="ga_xxxxxxxx..."   # the plaintext returned by api-token-add

curl -s -H "Authorization: Bearer $TOKEN" \
  http://127.0.0.1:3080/dsh-google-authenticator/v1/codes/github
```

### PowerShell

```powershell
$headers = @{ Authorization = "Bearer $env:GA_TOKEN" }
$r = Invoke-RestMethod -Headers $headers `
  -Uri 'http://127.0.0.1:3080/dsh-google-authenticator/v1/codes/github'
$r.value.code        # e.g. "123456"
$r.value.remaining   # seconds left
```

### Python

```python
import os, requests

BASE = "http://127.0.0.1:3080/dsh-google-authenticator/v1"
s = requests.Session()
s.headers["Authorization"] = f"Bearer {os.environ['GA_TOKEN']}"

r = s.get(f"{BASE}/codes/github").json()
assert r["ok"], r["error"]
print(r["value"]["code"], r["value"]["remaining"], "seconds left")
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

## 6. Security boundary and limits

- **Account secrets (base32) never appear in any response of this API**; revealing them stays with the panel's *Show secret* button and the tool's `secret` / `uri` actions.
- Read-only: accounts and tokens cannot be created, changed, or deleted through it.
- Token comparison is constant-time; revocation is immediate, with no cache grace period.
- The API listens on the DSH web server address (loopback by default). **Do not expose it to the public internet directly**; if remote access is required, put it behind a TLS reverse proxy with your own access control.
- Fully separate from the panel API (`/dsh-google-authenticator/api`, browser-credential fence); the two authentications are not interchangeable.

## 7. Quick start (three steps)

1. In a DSH session, ask the agent to run the `authenticator` tool with `api-token-add` (e.g. `name: "my-script"`); save the returned `ga_...` plaintext.
2. Make sure the account is enrolled (panel, or the tool's `add`).
3. Call `GET /dsh-google-authenticator/v1/codes/<account>` with `Authorization: Bearer ga_...` and read `value.code`.
