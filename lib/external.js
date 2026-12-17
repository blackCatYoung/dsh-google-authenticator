/**
 * The external read-only API — one fenced HTTP route other applications call
 * with a bearer token, so a script or another system can fetch the live code
 * without a browser session.
 *
 * Design decisions:
 * - A SEPARATE prefix (`/dsh-google-authenticator/v1`) from the panel route,
 *   because the panel fence demands a browser credential while this fence
 *   demands `Authorization: Bearer <token>` — mixing them would weaken both.
 * - Read-only on purpose: `GET` endpoints for accounts/codes/verify only.
 *   Enrolling, removing and revealing secrets stay on the panel and the
 *   `authenticator` tool, where a human or the agent is in the loop.
 * - Tokens are 256-bit random values stored ONLY as SHA-256 hashes in
 *   credential records (`dsh-google-authenticator/api-<id>`), so the store
 *   never holds a usable token. The plaintext is shown exactly once, by the
 *   tool call that minted it. Revocation takes effect on the next request.
 * - The same `{ ok, value } / { ok, error: { code, message } }` envelope as
 *   the panel API, always JSON, always `cache-control: no-store`.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { slugify } from './totp.js'

/** The path this route owns. */
export const EXTERNAL_API_PATH = '/dsh-google-authenticator/v1'

/** Credential-record ids for tokens carry this prefix (accounts never do). */
const TOKEN_PREFIX = 'api-'
const TOKEN_SCOPE_PREFIX = `dsh-google-authenticator/${TOKEN_PREFIX}`

/** Upper bound on stored API tokens. */
export const MAX_TOKENS = 20

/** A rejection carrying the HTTP status and machine-readable code. */
function httpError(status, code, message) {
  return Object.assign(new Error(message), { status, code })
}

/** Answer with one JSON document, never cached. */
function writeJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

/** SHA-256 of a presented token, hex — the only form ever stored or compared. */
function hashToken(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** Constant-time hex-digest comparison. */
function digestEquals(left, right) {
  const a = Buffer.from(String(left), 'utf8')
  const b = Buffer.from(String(right), 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Build the token store and the external route.
 * @param ctx - a Cordis context carrying the `credentials` service.
 * @param authenticator - the service built by `createAuthenticator`.
 * @returns `{ handler, tokens }` — the route handler and the token surface the
 *   `authenticator` tool drives.
 */
export function createExternalApi(ctx, authenticator) {
  const credentials = ctx.credentials
  const keyFor = (id) => `dsh-google-authenticator/${TOKEN_PREFIX}${id}`

  /** Read one token record, or `undefined` when nothing usable is stored. */
  async function readToken(id) {
    const record = await credentials.readRecord(keyFor(id))
    if (!record || record.kind !== 'grant') return undefined
    const payload = record.payload
    if (typeof payload !== 'object' || payload === null) return undefined
    if (typeof payload.hash !== 'string' || payload.hash === '') return undefined
    return {
      id,
      name: typeof payload.name === 'string' && payload.name !== '' ? payload.name : id,
      hash: payload.hash,
      createdAt: typeof payload.createdAt === 'string' ? payload.createdAt : undefined,
      lastUsedAt: typeof payload.lastUsedAt === 'string' ? payload.lastUsedAt : undefined,
    }
  }

  /** Every stored token record (never a hash), ordered by id. */
  async function listTokenRecords() {
    const entries = await credentials.listRecords()
    const ids = entries
      .map((entry) => String(entry.key))
      .filter((key) => key.startsWith(TOKEN_SCOPE_PREFIX))
      .map((key) => key.slice(TOKEN_SCOPE_PREFIX.length))
    const tokens = []
    for (const id of ids) {
      const token = await readToken(id)
      if (token) tokens.push(token)
    }
    return tokens.sort((left, right) => left.id.localeCompare(right.id))
  }

  /** The public view of one token: never the hash, never the plaintext. */
  function publicToken(token) {
    const view = { id: token.id, name: token.name }
    if (token.createdAt !== undefined) view.createdAt = token.createdAt
    if (token.lastUsedAt !== undefined) view.lastUsedAt = token.lastUsedAt
    return view
  }

  /** Resolve a human reference (id or name) to one token record. */
  async function resolveToken(reference) {
    const wanted = String(reference ?? '').trim().toLowerCase()
    if (wanted === '') throw new Error('a token id or name is required')
    const tokens = await listTokenRecords()
    if (tokens.length === 0) throw new Error('no API token is stored yet; mint one with api-token-add first')
    const matches = [
      ...tokens.filter((token) => token.id === wanted),
      ...tokens.filter((token) => token.name.toLowerCase() === wanted),
      ...tokens.filter((token) => token.id.startsWith(wanted)),
    ]
    const unique = [...new Set(matches)]
    if (unique.length === 1) return unique[0]
    if (unique.length > 1) {
      throw new Error(`token "${reference}" is ambiguous: ${unique.map((token) => token.id).join(', ')}`)
    }
    throw new Error(`no API token matches "${reference}" (stored: ${tokens.map((token) => token.id).join(', ')})`)
  }

  const tokens = {
    /** Mint a token; the plaintext is returned exactly once. */
    async add(name) {
      const label = typeof name === 'string' && name.trim() !== '' ? name.trim() : 'default'
      const id = slugify(label) || `token-${randomBytes(4).toString('hex')}`
      if (id.startsWith('acct-')) throw new Error('that token name collides with an account id; choose another')
      const existing = await readToken(id)
      if (existing) throw new Error(`token "${id}" already exists (remove it first, or choose another name)`)
      if ((await listTokenRecords()).length >= MAX_TOKENS) {
        throw new Error(`at most ${MAX_TOKENS} API tokens are supported; remove one first`)
      }
      const token = `ga_${randomBytes(32).toString('hex')}`
      const now = new Date().toISOString()
      await credentials.modifyRecord(keyFor(id), async () => ({
        kind: 'grant',
        payload: { name: label, hash: hashToken(token), createdAt: now },
      }))
      return { id, name: label, token, createdAt: now }
    },

    /** Every stored token, without any secret material. */
    async list() {
      return (await listTokenRecords()).map(publicToken)
    },

    /** Revoke one token; the next request presenting it is refused. */
    async remove(reference) {
      const token = await resolveToken(reference)
      await credentials.deleteRecord(keyFor(token.id))
      return publicToken(token)
    },
  }

  /**
   * Authenticate one request by its bearer token.
   * @returns The matching token record.
   * @throws A 401 error when the header is absent, malformed, or unknown.
   */
  async function authenticate(req) {
    const header = req.headers?.authorization
    const match = typeof header === 'string' ? /^Bearer\s+(\S+)$/iu.exec(header.trim()) : null
    if (!match) {
      throw httpError(401, 'unauthorized', 'missing or malformed Authorization header (expected "Bearer <token>")')
    }
    const presented = hashToken(match[1])
    for (const token of await listTokenRecords()) {
      if (digestEquals(token.hash, presented)) {
        // Best-effort usage stamp: a failed write must not fail the request.
        const now = new Date().toISOString()
        try {
          await credentials.modifyRecord(keyFor(token.id), async (current) => {
            if (!current || current.kind !== 'grant') return undefined
            return { kind: 'grant', payload: { ...current.payload, lastUsedAt: now } }
          })
        } catch { /* the stamp is informational only */ }
        return token
      }
    }
    throw httpError(401, 'unauthorized', 'unknown or revoked API token')
  }

  /** One GET endpoint, returning the envelope's `value`. */
  async function dispatch(pathname, query) {
    if (pathname === '/accounts') {
      return { accounts: await authenticator.listPublic() }
    }
    if (pathname === '/codes') {
      return { accounts: await authenticator.listWithCodes() }
    }
    const codeMatch = /^\/codes\/([^/]+)$/u.exec(pathname)
    if (codeMatch) {
      return await authenticator.code(decodeURIComponent(codeMatch[1]))
    }
    if (pathname === '/verify') {
      const account = query.get('account')
      const code = query.get('code')
      if (!account || !code) {
        throw httpError(400, 'request-error', 'verify needs the "account" and "code" query parameters')
      }
      return await authenticator.verify(account, code)
    }
    throw httpError(404, 'no-such-endpoint', `unknown endpoint "${pathname}"`)
  }

  async function handler(req, res) {
    try {
      await authenticate(req)
      if (req.method !== 'GET') {
        throw httpError(405, 'method-error', 'method not allowed (the external API is read-only; use GET)')
      }
      const url = new URL(req.url ?? '/', 'http://dsh.internal')
      if (!url.pathname.startsWith(EXTERNAL_API_PATH + '/')) {
        throw httpError(404, 'no-such-endpoint', 'unknown endpoint')
      }
      const pathname = url.pathname.slice(EXTERNAL_API_PATH.length)
      writeJson(res, 200, { ok: true, value: await dispatch(pathname, url.searchParams) })
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 400
      const code = typeof error?.code === 'string' ? error.code : 'request-error'
      const message = error instanceof Error ? error.message : String(error)
      writeJson(res, status, { ok: false, error: { code, message } })
    }
  }

  return { handler, tokens }
}
