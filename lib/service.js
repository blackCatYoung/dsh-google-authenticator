/**
 * The plugin's one domain implementation.
 *
 * The model-facing `authenticator` tool and the sidebar panel are two surfaces
 * over these methods; neither re-implements account handling. Every method
 * returns plain JSON values, and every rejection is a plain `Error` whose
 * message a model or a human can act on.
 */

import { createStore } from './store.js'
import {
  DEFAULT_ALGORITHM, DEFAULT_DIGITS, DEFAULT_PERIOD, DIGITS, PERIODS,
  groupCode, normalizeAlgorithm, normalizeSecret, otpauthUri, parseOtpauthUri,
  randomSecret, slugify, totp, verifyTotp,
} from './totp.js'

const ACTIONS = [
  'list', 'code', 'add', 'remove', 'uri', 'secret', 'verify',
  'api-token-add', 'api-token-list', 'api-token-remove',
]

/** Coerce a config value into one of a fixed set of numbers. */
function pick(value, allowed, fallback) {
  const number = Number(value)
  return allowed.includes(number) ? number : fallback
}

/** Coerce a config value into an integer inside a range. */
function clamp(value, fallback, min, max) {
  const number = Number(value)
  return Number.isInteger(number) && number >= min && number <= max ? number : fallback
}

/** Trim to a non-empty string, or `undefined`. */
function text(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** Render a code the way the mobile app does. */
function formatList(rows) {
  if (rows.length === 0) {
    return 'No TOTP accounts are stored yet. Add one from the Google Authenticator panel '
      + 'in the sidebar, or through the `authenticator` tool.'
  }
  const width = Math.max(...rows.map((row) => row.id.length))
  const lines = rows.map((row) => {
    const issuer = row.issuer ? `  (${row.issuer})` : ''
    return `${row.id.padEnd(width)}  ${groupCode(row.code)}  ${String(row.remaining).padStart(2)}s left`
      + `  ${row.algorithm}/${row.digits}/${row.period}s${issuer}`
  })
  const header = `${rows.length} account${rows.length === 1 ? '' : 's'}`
  return [header, '', ...lines].join('\n')
}

/** Render one account's current code. */
function formatCode(result) {
  const account = result.account
  const issuer = account.issuer ? ` (${account.issuer})` : ''
  return `${account.id}${issuer}: ${groupCode(result.code)} — ${result.remaining}s left`
    + ` (${account.algorithm}, ${account.digits} digits, ${account.period}s period)`
}

/** Render the outcome of adding an account. */
function formatAdded(result) {
  const account = result.account
  const lines = [
    `${result.created ? 'Added' : 'Updated'} account "${account.id}"`
      + ` (${account.algorithm}, ${account.digits} digits, ${account.period}s).`,
  ]
  if (result.generated) {
    lines.push('', `Secret (shown once): ${result.secret}`, `Provisioning URI: ${result.uri}`)
  }
  return lines.join('\n')
}

/** The account fields safe to hand out anywhere. */
function publicAccount(account) {
  const view = {
    id: account.id,
    algorithm: account.algorithm,
    digits: account.digits,
    period: account.period,
  }
  if (typeof account.label === 'string' && account.label !== '') view.label = account.label
  if (typeof account.issuer === 'string' && account.issuer !== '') view.issuer = account.issuer
  return view
}

/**
 * Build the authenticator service.
 * @param ctx - a Cordis context carrying `credentials`.
 * @param config - this plugin's row configuration.
 * @returns The service, exposing the action surface shared by the tool and the panel.
 */
export function createAuthenticator(ctx, config) {
  const store = createStore(ctx)
  // Attached by index.js after the external API is built (it needs this
  // service, so the dependency runs the other way).
  let apiTokens
  const settings = {
    defaultDigits: pick(config?.defaultDigits, DIGITS, DEFAULT_DIGITS),
    defaultPeriod: pick(config?.defaultPeriod, PERIODS, DEFAULT_PERIOD),
    driftWindow: clamp(config?.driftWindow, 1, 0, 10),
    maxAccounts: clamp(config?.maxAccounts, 25, 1, 200),
  }

  /** Resolve a human reference (id, label, or unique id prefix) to one account. */
  async function resolve(reference) {
    const wanted = String(reference ?? '').trim().toLowerCase()
    if (wanted === '') throw new Error('an account id is required')
    const accounts = await store.list()
    if (accounts.length === 0) throw new Error('no TOTP account is stored yet; add one first')
    const matches = [
      ...accounts.filter((account) => account.id === wanted),
      ...accounts.filter((account) => account.label.toLowerCase() === wanted),
      ...accounts.filter((account) => account.id.startsWith(wanted)),
    ]
    const unique = [...new Set(matches)]
    if (unique.length === 1) return unique[0]
    if (unique.length > 1) {
      throw new Error(`account "${reference}" is ambiguous: ${unique.map((account) => account.id).join(', ')}`)
    }
    throw new Error(`no TOTP account matches "${reference}" (stored: ${accounts.map((account) => account.id).join(', ')})`)
  }

  /** Current code plus account facts, secret excluded. */
  async function code(reference) {
    const account = await resolve(reference)
    const current = totp(account.secret, {
      algorithm: account.algorithm, digits: account.digits, period: account.period,
    })
    return {
      account: publicAccount(account),
      code: current.code,
      remaining: current.remaining,
    }
  }

  /** Every account's public facts, without codes (for the external API). */
  async function listPublic() {
    const rows = []
    for (const account of await store.list()) rows.push(publicAccount(account))
    return rows
  }

  /** Every account with its current code. */
  async function listWithCodes() {
    const rows = []
    for (const account of await store.list()) {
      const current = totp(account.secret, {
        algorithm: account.algorithm, digits: account.digits, period: account.period,
      })
      rows.push({ ...publicAccount(account), code: current.code, remaining: current.remaining })
    }
    return rows
  }

  /** Store a new account, or replace one, from a secret, a URI, or a fresh secret. */
  async function add(input) {
    const material = text(input.secret)
    const wantsGenerated = input.generate === true
    if (material !== undefined && wantsGenerated) {
      throw new Error('pass either a secret (or otpauth:// URI) or generate: true, not both')
    }
    if (material === undefined && !wantsGenerated) {
      throw new Error('add needs a base32 secret, an otpauth:// URI, or generate: true')
    }

    let spec
    let generated = false
    if (material !== undefined && material.toLowerCase().startsWith('otpauth://')) {
      const parsed = parseOtpauthUri(material)
      spec = {
        label: text(input.label) ?? parsed.label,
        issuer: text(input.issuer) ?? parsed.issuer,
        secret: parsed.secret,
        algorithm: normalizeAlgorithm(text(input.algorithm) ?? parsed.algorithm),
        digits: pick(input.digits ?? parsed.digits, DIGITS, settings.defaultDigits),
        period: pick(input.period ?? parsed.period, PERIODS, settings.defaultPeriod),
      }
    } else {
      spec = {
        label: text(input.label) ?? text(input.account) ?? text(input.issuer) ?? 'account',
        issuer: text(input.issuer),
        secret: material === undefined ? randomSecret() : normalizeSecret(material),
        algorithm: normalizeAlgorithm(input.algorithm ?? DEFAULT_ALGORITHM),
        digits: pick(input.digits, DIGITS, settings.defaultDigits),
        period: pick(input.period, PERIODS, settings.defaultPeriod),
      }
      generated = material === undefined
    }

    if (text(input.label) !== undefined) spec.label = text(input.label)
    // The name is a label for a human: it may be Chinese, an emoji, anything.
    // Only the record id has to be ASCII, and `slugify` always finds one.
    const named = text(input.account) ?? text(input.label) ?? spec.issuer ?? spec.label
    const id = slugify(named) || `acct-${randomSecret().slice(0, 8).toLowerCase()}`

    const existing = await store.read(id)
    if (existing && input.overwrite !== true) {
      throw new Error(`account "${id}" already exists (pass overwrite: true, or --overwrite, to replace it)`)
    }
    if (!existing && (await store.list()).length >= settings.maxAccounts) {
      throw new Error(`at most ${settings.maxAccounts} accounts are supported (raise maxAccounts in the plugin configuration)`)
    }
    const now = new Date().toISOString()
    const account = {
      id,
      label: spec.label,
      issuer: spec.issuer,
      secret: spec.secret,
      algorithm: spec.algorithm,
      digits: spec.digits,
      period: spec.period,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    await store.write(account)
    return {
      created: existing === undefined,
      generated,
      account: publicAccount(account),
      ...(generated ? { secret: account.secret, uri: otpauthUri(account) } : {}),
    }
  }

  /** Delete one account. */
  async function remove(reference) {
    const account = await resolve(reference)
    await store.remove(account.id)
    return { account: publicAccount(account) }
  }

  /** Reveal the provisioning URI of one account. */
  async function uri(reference) {
    const account = await resolve(reference)
    return { account: publicAccount(account), uri: otpauthUri(account) }
  }

  /** Reveal the base32 secret of one account. */
  async function secret(reference) {
    const account = await resolve(reference)
    return { account: publicAccount(account), secret: account.secret }
  }

  /** Check a candidate code against one account. */
  async function verify(reference, candidate) {
    const presented = text(candidate)
    if (presented === undefined) throw new Error('verify needs the code to check')
    const account = await resolve(reference)
    const outcome = verifyTotp(account.secret, presented, {
      algorithm: account.algorithm,
      digits: account.digits,
      period: account.period,
      drift: settings.driftWindow,
    })
    const current = totp(account.secret, {
      algorithm: account.algorithm, digits: account.digits, period: account.period,
    })
    return {
      account: publicAccount(account),
      valid: outcome.valid,
      drift: outcome.valid ? outcome.drift : undefined,
      remaining: current.remaining,
    }
  }

  return {
    settings,
    resolve,
    code,
    listPublic,
    listWithCodes,
    add,
    remove,
    uri,
    secret,
    verify,

    /** Wire in the external API's token surface (called once by index.js). */
    attachApiTokens(tokens) { apiTokens = tokens },

    /**
     * One `authenticator` tool call.
     * @param args - validated tool arguments.
     * @returns The declared tool output value.
     */
    async run(args) {
      const action = String(args?.action ?? '')
      switch (action) {
        case 'list': {
          const rows = await listWithCodes()
          return { ok: true, action, text: formatList(rows), accounts: rows }
        }
        case 'code': {
          const row = await code(args?.account)
          return {
            ok: true,
            action,
            text: formatCode(row),
            account: row.account,
            code: row.code,
            remaining: row.remaining,
          }
        }
        case 'add': {
          const result = await add({
            account: args?.account,
            secret: args?.secret,
            label: args?.label,
            issuer: args?.issuer,
            algorithm: args?.algorithm,
            digits: args?.digits,
            period: args?.period,
            generate: args?.generate,
            overwrite: args?.overwrite,
          })
          return {
            ok: true,
            action,
            text: formatAdded(result),
            account: result.account,
            created: result.created,
            generated: result.generated,
            ...(result.secret === undefined ? {} : { secret: result.secret, uri: result.uri }),
          }
        }
        case 'remove': {
          const result = await remove(args?.account)
          return {
            ok: true,
            action,
            text: `Removed account "${result.account.id}".`,
            account: result.account,
          }
        }
        case 'uri': {
          const result = await uri(args?.account)
          return {
            ok: true,
            action,
            text: `${result.account.id}: ${result.uri}\n(This URI contains the account secret; treat it as a secret.)`,
            account: result.account,
            uri: result.uri,
          }
        }
        case 'secret': {
          const result = await secret(args?.account)
          return {
            ok: true,
            action,
            text: `${result.account.id}: ${result.secret}\n(This is the base32 shared secret; treat it as a secret.)`,
            account: result.account,
            secret: result.secret,
          }
        }
        case 'verify': {
          const result = await verify(args?.account, args?.code)
          const text = result.valid
            ? `Code ${groupCode(String(args?.code).replace(/[\s-]/gu, ''))} is valid for "${result.account.id}"`
              + ` (drift ${result.drift}; ${result.remaining}s left in its step).`
            : `Code ${String(args?.code)} is NOT valid for "${result.account.id}".`
          return {
            ok: true,
            action,
            text,
            account: result.account,
            valid: result.valid,
            ...(result.drift === undefined ? {} : { drift: result.drift }),
            remaining: result.remaining,
          }
        }
        case 'api-token-add': {
          const result = await apiTokens.add(args?.name)
          const text = [
            `Minted API token "${result.id}" (name: ${result.name}).`,
            '',
            `Token (shown once): ${result.token}`,
            '',
            'Use it as "Authorization: Bearer <token>" against the read-only external API',
            '(GET /dsh-google-authenticator/v1/codes). Only the SHA-256 hash is stored;',
            'this plaintext cannot be recovered — mint a new token if it is lost.',
          ].join('\n')
          return { ok: true, action, text, tokenId: result.id, token: result.token }
        }
        case 'api-token-list': {
          const rows = await apiTokens.list()
          const text = rows.length === 0
            ? 'No API tokens are stored. Mint one with api-token-add to enable the external API.'
            : [`${rows.length} API token${rows.length === 1 ? '' : 's'}`, '',
              ...rows.map((row) => `${row.id}  (${row.name})`
                + `${row.lastUsedAt ? `  last used ${row.lastUsedAt}` : '  never used'}`)].join('\n')
          return { ok: true, action, text, tokens: rows }
        }
        case 'api-token-remove': {
          const removedToken = await apiTokens.remove(args?.account ?? args?.name)
          return {
            ok: true,
            action,
            text: `Revoked API token "${removedToken.id}". Requests presenting it are refused from now on.`,
            tokenId: removedToken.id,
          }
        }
        default:
          throw new Error(`unknown action "${action}" (expected one of ${ACTIONS.join(', ')})`)
      }
    },
  }
}
