Google Authenticator (TOTP) for DSH: two-step verification codes without reaching for a phone.

**What it adds**

- A panel in the **left sidebar**: every stored account with the code valid right now and a countdown bar that refreshes the code when its step ends. Each row has a **Copy code** button that puts the live code on the clipboard in one click (and briefly confirms it), disabled while the step is already spent. Add an account by pasting a base32 secret or an `otpauth://` URI, or mint a brand-new secret and copy its provisioning URI; reveal an account's provisioning material for a new device; remove an account after an in-place confirmation.
- The `authenticator` tool, so an agent can list every stored account with its current code, enroll an account, mint a secret for a phone, check a code the user read out, and remove an account.
- A **read-only external API** at `/dsh-google-authenticator/v1` for other applications and scripts: `GET /accounts`, `/codes`, `/codes/<account>` and `/verify`, authenticated by `Authorization: Bearer <token>`. Tokens are minted, listed and revoked with the tool's `api-token-add` / `api-token-list` / `api-token-remove` actions. Full reference: `docs/EXTERNAL-API.md` (Chinese: `docs/EXTERNAL-API.zh.md`).

**Where the secrets live**

One credential record per account (kind `grant`, scope `dsh-google-authenticator`), written through the credential seam. No secret is ever placed in configuration, in a workspace file, or in the session log. Codes are computed on the Host and the panel fetches them over a route declared `auth: 'required'` to the WebServer, which applies the connection's Host/Origin trust fence and requires a live browser credential — an untrusted origin, or a request without one, is rejected before the handler runs and never sees a code. The external API is a separate prefix fenced by its bearer token; tokens are stored only as SHA-256 hashes in credential records (`api-<id>`), shown once at minting, and revocation takes effect on the next request. The external API never returns account secrets. The *Show secret* button and the tool's `secret` / `uri` actions reveal provisioning material on purpose, for setting up another device, and say so.

**How it computes codes**

An independent RFC 4226 / RFC 6238 implementation over `node:crypto` (HMAC-SHA1/256/512, dynamic truncation, unpadded base32). No dependencies, no network, no subprocess. Verification tolerates the configured clock drift.

**Configuration**

`defaultDigits` (6), `defaultPeriod` (30), `driftWindow` (1) and `maxAccounts` (25) shape new accounts and verification; each stored account keeps the algorithm, digit count and period it was enrolled with, so 8-digit and 60-second services work as well.
