# dsh-google-authenticator

Google Authenticator (RFC 6238 TOTP) inside DSH, with no phone and no browser extension in the loop.

The plugin adds a **panel to the left sidebar**: your accounts, their live codes and a countdown, all in the GUI you are already using.

Three surfaces, one implementation:

- the **sidebar panel** for the person using the GUI — add, reveal and remove accounts, and read the code that is valid right now;
- the **`authenticator` tool**, so an agent can list codes, enroll an account, or check a code the user just read out;
- a **read-only external API** (`/dsh-google-authenticator/v1`), so other applications and scripts can fetch live codes with a bearer token — see [docs/EXTERNAL-API.md](docs/EXTERNAL-API.md) ([中文](docs/EXTERNAL-API.zh.md)).

Account secrets are stored as DSH **credential records** — one `grant` record per account — so they never appear in configuration, in the workspace, or in the session log. Codes are computed on the Host, so the secrets never reach the browser.

## Usage

### The panel

Open the keyhole icon in the left sidebar. The panel lists every account with its current code and a countdown bar; a code refreshes by itself when its step ends.

- **Copy code** — one click on each row copies the live code (digits only, no space) and flips the label to *Code copied* for a moment; it is disabled once the current step is spent, so a dead code is never handed over.
- **Add account** — paste a base32 secret (`JBSWY3DPEHPK3PXP`) or a full `otpauth://totp/…` URI, or tick *Mint a new secret* to have one generated. A generated secret is shown once, with its provisioning URI, in a card you can copy from.
- **Show secret** — reveals the provisioning URI and secret of an existing account, for enrolling a new device.
- **Remove** — asks for confirmation in place, then deletes the account.

### The tool

Talk to the agent:

> What is my GitHub verification code?

| Action | Effect |
| --- | --- |
| `list` | every account with the code valid right now |
| `code` | one account's current code |
| `add` | enroll from a base32 secret, an `otpauth://` URI, or `generate: true` |
| `remove` | delete an account |
| `uri` / `secret` | reveal provisioning material for a new device |
| `verify` | check a code the user read out, allowing clock drift |
| `api-token-add` | mint a bearer token for the external API (plaintext shown once) |
| `api-token-list` | list API tokens with creation and last-used times |
| `api-token-remove` | revoke an API token; effective on the next request |

Accounts may be referenced by id, by label, or by a unique id prefix.

### The external API

Other applications call `GET /dsh-google-authenticator/v1/{accounts,codes,codes/<account>,verify}` with `Authorization: Bearer <token>`. Tokens are minted by the tool's `api-token-add`, stored only as SHA-256 hashes in credential records, and revoked instantly by `api-token-remove`. The API is read-only and never returns account secrets. Full reference: [docs/EXTERNAL-API.md](docs/EXTERNAL-API.md) ([中文](docs/EXTERNAL-API.zh.md)).

## Configuration

| Key | Default | Meaning |
| --- | --- | --- |
| `defaultDigits` | `6` | code length for accounts that do not declare one |
| `defaultPeriod` | `30` | seconds per code step for accounts that do not declare one |
| `driftWindow` | `1` | accepted step distance in each direction when verifying |
| `maxAccounts` | `25` | upper bound on stored accounts |

Edit these on the bundle's page in the Plugins view, or as the `config` of the `google-authenticator` row.

## How it is built

- `index.js` — the Host half: the `authenticator` tool, the panel's data route, and the external API route.
- `lib/totp.js` — RFC 4226 / RFC 6238 on top of `node:crypto` only.
- `lib/store.js` — one credential record per account.
- `lib/service.js` — the domain surface both halves call.
- `lib/api.js` — the fenced JSON route the panel posts to.
- `lib/external.js` — the bearer-token read-only API and its token store.
- `client/client.js` — the panel itself: a hand-written client bundle (`window.__ModuleLoader__` factory, `react` only, no build step).

The panel route is registered with the WebServer's `auth: 'required'` policy: admission checks both the connection's Host/Origin source fence and a live browser credential before the handler runs, so an untrusted origin, or a request without a live browser credential, gets a rejection and never sees a code. The external API is a separate prefix declared `auth: 'anonymous'` at the WebServer layer (non-browser clients have no login cookie) and is fenced by its bearer token instead; the connection's Host/Origin source check still applies. The client resolves the route against the page's own base, so a GUI behind a reverse-proxy prefix still reaches it.

## How codes are computed

`lib/totp.js` is an independent RFC 4226 / RFC 6238 implementation on top of `node:crypto`: HMAC-SHA1/256/512 over the 8-byte big-endian counter, dynamic truncation, and unpadded base32. No dependencies, no network access.

## Security notes

- A TOTP secret is a password-equivalent: anyone holding it can generate every future code. This plugin keeps them in the credential store only.
- The `secret` and `uri` actions, and the panel's *Show secret* button, reveal them on purpose, for enrolling a new device; treat their output as a secret.
- Generated secrets are returned exactly once, by the call that minted them.
- External API tokens are 256-bit random values stored only as SHA-256 hashes; the plaintext is shown once, comparison is constant-time, and revocation is immediate. A token grants live codes for every account — treat it like a password.
- The plugin never sends a secret anywhere: no telemetry, no outbound HTTP, no child process.

## Development

```sh
npm test        # RFC 4226/6238 vectors, the host half, and the client bundle contract
```

- `test/rfc6238.test.mjs` — the published vectors.
- `test/service.test.mjs` — calls `apply()` with stand-in registries, drives the tool and the panel route, and checks every returned value against the declared output schema.
- `test/client.test.mjs` — loads the client bundle through a fake `__ModuleLoader__` and asserts the exact slot registrations that put the panel in the sidebar.

The plugin is a DSH bundle: install the directory with `plugin_manager install_bundle`, and it takes effect (a new bundle activates by HMR; replacing an already-installed package needs a restart). Changing the client bundle needs a page refresh.
