/**
 * The panel's JSON API — one fenced HTTP route the client half calls.
 *
 * Why a route instead of a Remote method: the panel is a plain `main` slot
 * component with no session binding, so it needs no RPC surface, no streaming
 * and no host-side state machine. A POST route carrying a method name is the
 * smallest shape that works. Admission is enforced by the WebServer route
 * declaration (`auth: 'required'`), which rejects an untrusted Host/Origin —
 * or a request without a live browser credential — before this handler runs,
 * so no TOTP code is ever served to an unadmitted caller.
 *
 * Envelope, matching the rest of the harness: `{ ok: true, value }` on success
 * and `{ ok: false, error: { code, message } }` on failure, always JSON, never
 * cached.
 */

/** The path this route owns; the client resolves the same string relatively. */
export const API_PATH = '/dsh-google-authenticator/api'

/** Refuse bodies larger than this: a secret is a few dozen bytes. */
const BODY_LIMIT = 64 * 1024

/** Answer with one JSON document. */
function writeJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

/** Collect and decode a request body, refusing anything oversized. */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > BODY_LIMIT) {
        reject(new Error('the request body is too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** Parse a JSON object body, tolerating an empty one. */
function parseBody(raw) {
  if (raw.trim() === '') return {}
  let value
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error('the request body is not valid JSON')
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('the request body must be a JSON object')
  }
  return value
}

/**
 * Build the route handler.
 * @param authenticator - the service built by `createAuthenticator`.
 * @returns A `(req, res) => Promise<void>` handler for `webServer.register`.
 */
export function createApiHandler(authenticator) {
  /** One method call, returning the envelope's `value`. */
  async function dispatch(method, payload) {
    switch (method) {
      case 'list':
        return {
          accounts: await authenticator.listWithCodes(),
          settings: authenticator.settings,
        }
      case 'add':
        return await authenticator.add({
          account: payload.account,
          secret: payload.secret,
          label: payload.label,
          issuer: payload.issuer,
          algorithm: payload.algorithm,
          digits: payload.digits,
          period: payload.period,
          generate: payload.generate === true,
          overwrite: payload.overwrite === true,
        })
      case 'remove':
        return await authenticator.remove(payload.account)
      case 'reveal': {
        const provisioning = await authenticator.uri(payload.account)
        const material = await authenticator.secret(payload.account)
        return {
          account: provisioning.account,
          uri: provisioning.uri,
          secret: material.secret,
        }
      }
      default:
        throw Object.assign(new Error(`unknown method "${method}"`), { status: 404, code: 'no-such-method' })
    }
  }

  return async function handleRequest(req, res) {
    if (req.method !== 'POST') {
      writeJson(res, 405, { ok: false, error: { code: 'method-error', message: 'method not allowed' } })
      return
    }

    const pathname = new URL(req.url ?? '/', 'http://dsh.internal').pathname
    const method = pathname.startsWith(API_PATH + '/')
      ? decodeURIComponent(pathname.slice(API_PATH.length + 1))
      : ''

    try {
      const payload = parseBody(await readBody(req))
      writeJson(res, 200, { ok: true, value: await dispatch(method, payload) })
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 400
      const code = typeof error?.code === 'string' ? error.code : 'request-error'
      const message = error instanceof Error ? error.message : String(error)
      writeJson(res, status, { ok: false, error: { code, message } })
    }
  }
}
