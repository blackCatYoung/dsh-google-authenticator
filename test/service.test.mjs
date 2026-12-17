/**
 * The host half, end to end but without DSH: `apply()` is called with stand-in
 * registries, and the registered tool and panel API are then driven the way the
 * harness would drive them. Run with `npm test`.
 */

import assert from 'node:assert/strict'
import { apply, Config } from '../index.js'
import { API_PATH } from '../lib/api.js'
import { EXTERNAL_API_PATH, MAX_TOKENS } from '../lib/external.js'
import { totp } from '../lib/totp.js'

let checks = 0

/** Reject anything the real provider would: values JSON cannot spell. */
function assertJsonValue(where, value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return
    throw new TypeError(`fake-credentials: ${where} holds a non-finite number`)
  }
  if (typeof value === 'object') {
    if (seen.has(value)) throw new TypeError(`fake-credentials: ${where} is cyclic`)
    if (Object.getPrototypeOf(value) === Object.prototype || Array.isArray(value)) {
      seen.add(value)
      for (const nested of Object.values(value)) assertJsonValue(where, nested, seen)
      seen.delete(value)
      return
    }
  }
  throw new TypeError(`fake-credentials: ${where} holds a value JSON cannot represent`)
}

/** A credential store with the seams `lib/store.js` uses. */
function createCredentials() {
  const records = new Map()
  return {
    records,
    async readRecord(key) { return records.get(key) },
    async listRecords() {
      return [...records.entries()].map(([key, record]) => ({ key, kind: record.kind }))
    },
    async modifyRecord(key, mutate) {
      const current = records.get(key)
      const next = await mutate(current)
      if (next === undefined) return current
      // Mirror the real provider's admission rule: a payload with an
      // `undefined` field or a class instance is a write failure, not a value.
      assertJsonValue(`record "${key}" payload`, next.payload)
      records.set(key, next)
      return next
    },
    async deleteRecord(key) { records.delete(key) },
  }
}

// JSON-Schema support check: the same keyword subset the tool registry accepts.
const SUPPORTED = new Set(['type', 'oneOf', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', 'description', 'title', 'default'])

/** Collect every unsupported keyword in a schema. */
function unsupportedKeywords(schema, where) {
  const problems = []
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) return problems
  for (const [key, value] of Object.entries(schema)) {
    if (!SUPPORTED.has(key)) problems.push(`${where}.${key} is not a supported keyword`)
    if (key === 'properties') {
      for (const [name, sub] of Object.entries(value)) problems.push(...unsupportedKeywords(sub, `${where}.properties.${name}`))
    }
    if (key === 'items') problems.push(...unsupportedKeywords(value, `${where}.items`))
    if (key === 'oneOf') value.forEach((sub, index) => problems.push(...unsupportedKeywords(sub, `${where}.oneOf[${index}]`)))
    if (key === 'additionalProperties' && typeof value !== 'boolean') problems.push(`${where}.additionalProperties must be boolean`)
  }
  return problems
}

/** Collect every way a value violates a schema. */
function violations(schema, value, path = 'value') {
  const problems = []
  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    problems.push(`${path}: ${JSON.stringify(value)} is not one of ${schema.enum.join(', ')}`)
  }
  if (schema.type !== undefined) {
    const matches = schema.type === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value)
      : schema.type === 'array' ? Array.isArray(value)
        : schema.type === 'integer' ? Number.isInteger(value)
          : schema.type === 'number' ? typeof value === 'number'
            : schema.type === 'boolean' ? typeof value === 'boolean'
              : schema.type === 'string' ? typeof value === 'string'
                : false
    if (!matches) {
      problems.push(`${path}: expected ${schema.type}, got ${JSON.stringify(value)}`)
      return problems
    }
  }
  if (schema.type === 'object') {
    for (const key of schema.required ?? []) {
      if (!(key in value) || value[key] === undefined) problems.push(`${path}: missing required property ${key}`)
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in (schema.properties ?? {}))) problems.push(`${path}: undeclared property ${key}`)
      }
    }
    for (const [key, sub] of Object.entries(schema.properties ?? {})) {
      if (key in value && value[key] !== undefined) problems.push(...violations(sub, value[key], `${path}.${key}`))
    }
  }
  if (schema.type === 'array' && schema.items !== undefined) {
    value.forEach((item, index) => problems.push(...violations(schema.items, item, `${path}[${index}]`)))
  }
  return problems
}

/** Assert a tool result is schema-clean. */
function clean(tool, result) {
  checks += 1
  assert.deepEqual(violations(tool.output.schema, result), [], `unsatisfied output schema for ${JSON.stringify(result?.action)}`)
  return result
}

/** Assert that `run` rejects with a message containing `fragment`. */
async function rejects(run, fragment) {
  checks += 1
  await assert.rejects(run, (error) => {
    assert.ok(error instanceof Error, `expected an Error, got ${typeof error}`)
    assert.match(error.message, new RegExp(fragment, 'u'))
    return true
  })
}

/** Wire `apply()` to stand-in registries and return what it registered. */
function mount(config = {}) {
  const credentials = createCredentials()
  const registered = {}
  const routes = []
  const ctx = {
    credentials,
    tools: { register(definition) { registered.tool = definition } },
    webServer: { register(route) { routes.push(route); return () => {} } },
    effect(fn) { registered.effect = fn() },
  }
  apply(ctx, config)
  return { credentials, tool: registered.tool, routes, records: credentials.records }
}

/** A fake request carrying one JSON body. */
function fakeRequest(url, body, { method = 'POST', trusted = true, headers } = {}) {
  const listeners = new Map()
  const req = {
    method,
    url,
    trusted,
    headers,
    on(event, fn) {
      listeners.set(event, [...(listeners.get(event) ?? []), fn])
      return req
    },
    destroy() {},
  }
  const ready = Promise.resolve().then(() => {
    const payload = body === undefined ? '' : JSON.stringify(body)
    for (const fn of listeners.get('data') ?? []) fn(Buffer.from(payload, 'utf8'))
    for (const fn of listeners.get('end') ?? []) fn()
  })
  return { req, ready }
}

/** A fake response capturing status, headers and body. */
function fakeResponse() {
  const res = {
    status: 0,
    headers: {},
    body: '',
    writeHead(status, headers) {
      res.status = status
      res.headers = headers ?? {}
      return res
    },
    end(chunk) {
      res.body = typeof chunk === 'string' ? chunk : ''
    },
  }
  return res
}

/** Drive the registered route the way the web server would. */
async function post(routes, method, body, options) {
  const route = routes.find((entry) => entry.path === API_PATH)
  assert.ok(route !== undefined, 'the panel api route is registered')
  const { req } = fakeRequest(`${API_PATH}/${method}`, body, options)
  const res = fakeResponse()
  await route.handler(req, res)
  checks += 1
  assert.equal(res.headers['cache-control'], 'no-store', 'codes are never cached')
  return { status: res.status, json: JSON.parse(res.body) }
}

/** Drive the external route the way the web server would. */
async function external(routes, suffix, { token, method = 'GET', headers } = {}) {
  const route = routes.find((entry) => entry.path === EXTERNAL_API_PATH)
  assert.ok(route !== undefined, 'the external api route is registered')
  const authHeaders = headers ?? (token === undefined ? {} : { authorization: `Bearer ${token}` })
  const { req } = fakeRequest(`${EXTERNAL_API_PATH}${suffix}`, undefined, { method, headers: authHeaders, trusted: false })
  const res = fakeResponse()
  await route.handler(req, res)
  checks += 1
  assert.equal(res.headers['cache-control'], 'no-store', 'codes are never cached')
  return { status: res.status, json: JSON.parse(res.body) }
}

// Configuration: the schema resolves to the documented defaults.
checks += 1
assert.equal(typeof Config, 'function', 'Config is a schemastery schema')
const defaults = Config({})
checks += 1
assert.equal(defaults.defaultDigits, 6)
checks += 1
assert.equal(defaults.defaultPeriod, 30)
checks += 1
assert.equal(defaults.driftWindow, 1)
checks += 1
assert.equal(defaults.maxAccounts, 25)

const { tool, routes, records } = mount()

// The tool is registered once and rejects junk schemas.
checks += 1
assert.equal(tool.name, 'authenticator')
checks += 1
assert.deepEqual(unsupportedKeywords(tool.parameters, 'parameters'), [])
checks += 1
assert.deepEqual(unsupportedKeywords(tool.output.schema, 'output.schema'), [])
checks += 1
assert.equal(tool.parameters.additionalProperties, false)
checks += 1
assert.deepEqual(tool.parameters.required, ['action'])
checks += 1
assert.deepEqual(tool.output.schema.required, ['ok', 'action', 'text'])
checks += 1
assert.match(tool.description, /Google Authenticator/u)

// Both routes are registered once, as prefixes, through ctx.effect:
// the fenced panel API and the bearer-token external API.
checks += 1
assert.equal(routes.length, 2, 'two routes, no duplicates')
checks += 1
assert.equal(routes[0].kind, 'prefix')
checks += 1
assert.equal(routes[0].path, API_PATH)
checks += 1
assert.equal(typeof routes[0].handler, 'function')
checks += 1
assert.equal(routes[1].kind, 'prefix')
checks += 1
assert.equal(routes[1].path, EXTERNAL_API_PATH)
checks += 1
assert.equal(typeof routes[1].handler, 'function')

/** One tool call through the registered definition. */
const call = (args, exec) => tool.execute(args, exec)

// An empty store says so instead of failing.
clean(tool, await call({ action: 'list' }))
checks += 1
assert.match((await call({ action: 'list' })).text, /No TOTP accounts are stored yet/u)
await rejects(() => call({ action: 'code', account: 'github' }), 'no TOTP account is stored')
await rejects(() => call({ action: 'delete' }), 'unknown action "delete"')

// add with generate:true mints a secret, shows it once, and stores it.
const added = clean(tool, await call({ action: 'add', account: 'GitHub', generate: true, issuer: 'Example' }))
checks += 1
assert.equal(added.ok, true)
checks += 1
assert.equal(added.action, 'add')
checks += 1
assert.equal(added.generated, true)
checks += 1
assert.equal(added.account.id, 'github', 'the id is slugified for the credential-key grammar')
checks += 1
assert.equal(added.account.issuer, 'Example')
checks += 1
assert.equal('secret' in added.account, false, 'the account view never carries the secret')
checks += 1
assert.match(added.secret, /^[A-Z2-7]{32}$/u, 'a generated secret is 160 bits of base32')
checks += 1
assert.equal(added.uri, `otpauth://totp/Example%3AGitHub?secret=${added.secret}&issuer=Example`)
checks += 1
assert.ok(records.has('dsh-google-authenticator/github'), 'the account is one credential record')
checks += 1
assert.equal(records.get('dsh-google-authenticator/github').kind, 'grant')
checks += 1
assert.equal(records.get('dsh-google-authenticator/github').payload.secret, added.secret)
checks += 1
assert.equal(JSON.stringify(added).includes('undefined'), false, 'no undefined leaks into tool output')

// list and code agree with the engine, and carry no secret.
const listed = clean(tool, await call({ action: 'list' }))
checks += 1
assert.equal(listed.accounts.length, 1)
checks += 1
assert.equal(listed.accounts[0].id, 'github')
checks += 1
assert.equal(listed.accounts[0].code, totp(added.secret, { digits: 6, period: 30, algorithm: 'SHA1' }).code)
checks += 1
assert.ok(listed.accounts[0].remaining >= 1 && listed.accounts[0].remaining <= 30)
checks += 1
assert.equal(JSON.stringify(listed).includes(added.secret), false, 'list never echoes a secret')

const single = clean(tool, await call({ action: 'code', account: 'GITHUB' }))
checks += 1
assert.equal(single.code, listed.accounts[0].code, 'references are case-insensitive')
checks += 1
assert.equal(single.remaining, listed.accounts[0].remaining)
checks += 1
assert.equal(JSON.stringify(single).includes(added.secret), false, 'code never echoes a secret')

// add from a pasted base32 secret with display spaces, plus step options.
const pasted = clean(tool, await call({
  action: 'add', account: 'work-mail', label: 'Work Mail',
  secret: 'JBSWY3DPEHPK3PXP', issuer: 'Example', digits: 8, period: 60, algorithm: 'sha256',
}))
checks += 1
assert.equal(pasted.generated, false)
checks += 1
assert.equal(pasted.secret, undefined, 'a supplied secret is never echoed back')
checks += 1
assert.equal(pasted.account.label, 'Work Mail')
checks += 1
assert.deepEqual(pasted.account.algorithm, 'SHA256', 'the algorithm name is normalized')
checks += 1
assert.equal(pasted.account.digits, 8)
checks += 1
assert.equal(pasted.account.period, 60)
const spaced = clean(tool, await call({ action: 'add', account: 'spacey', secret: 'jbsw y3dp ehpk 3pxp' }))
checks += 1
assert.equal(records.get('dsh-google-authenticator/spacey').payload.secret, 'JBSWY3DPEHPK3PXP')

// A name the key grammar cannot spell is still accepted: the label is kept
// verbatim and the record id comes from a digest.
const chinese = clean(tool, await call({ action: 'add', account: '例子', generate: true }))
checks += 1
assert.match(chinese.account.id, /^acct-[0-9a-f]{16}$/u, 'a Chinese name yields a digest id')
checks += 1
assert.equal(chinese.account.label, '例子', 'the Chinese label is kept verbatim')
checks += 1
assert.equal(records.get(`dsh-google-authenticator/${chinese.account.id}`).payload.label, '例子')
const chineseCode = clean(tool, await call({ action: 'code', account: '例子' }))
checks += 1
assert.match(chineseCode.code, /^[0-9]{6}$/u, 'the account is addressable by its own label')
// Bad material is still refused.
await rejects(() => call({ action: 'add', account: 'x', secret: 'not/base32!' }), 'not base32')
await rejects(() => call({ action: 'add', account: 'x' }), 'needs a base32 secret')
await rejects(() => call({ action: 'add', account: 'x', secret: 'JBSWY3DPEHPK3PXP', generate: true }), 'not both')

// Importing an otpauth:// URI, including the issuer embedded in the label.
const uri = 'otpauth://totp/Example%3Aada%40example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Example&algorithm=SHA512&digits=8&period=60'
const imported = clean(tool, await call({ action: 'add', account: 'ada', secret: uri }))
checks += 1
assert.equal(imported.account.label, 'ada@example.com', 'the URI label is kept when none is passed')
checks += 1
assert.equal(imported.account.issuer, 'Example')
checks += 1
assert.equal(imported.account.algorithm, 'SHA512')
checks += 1
assert.equal(imported.account.digits, 8)
checks += 1
assert.equal(imported.account.period, 60)
await rejects(() => call({ action: 'add', account: 'bad', secret: 'otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP' }), 'only otpauth://totp')
await rejects(() => call({ action: 'add', account: 'bad', secret: 'otpauth://totp/x' }), 'secret parameter')

// Re-adding refuses until asked to overwrite, and keeps the original creation date.
const firstCreatedAt = records.get('dsh-google-authenticator/github').payload.createdAt
await rejects(() => call({ action: 'add', account: 'github', generate: true }), 'already exists')
const replaced = clean(tool, await call({ action: 'add', account: 'github', generate: true, overwrite: true }))
checks += 1
assert.equal(replaced.created, false)
checks += 1
assert.notEqual(replaced.secret, added.secret, 'overwriting stores a new secret')
checks += 1
assert.equal(records.get('dsh-google-authenticator/github').payload.createdAt, firstCreatedAt,
  'overwriting keeps the original createdAt')

// References: a label, a unique prefix, an ambiguous prefix.
const byLabel = clean(tool, await call({ action: 'code', account: 'work mail' }))
checks += 1
assert.equal(byLabel.account.id, 'work-mail')
await call({ action: 'add', account: 'github-work', generate: true })
await call({ action: 'add', account: 'github-personal', generate: true })
const byPrefix = clean(tool, await call({ action: 'code', account: 'github-w' }))
checks += 1
assert.equal(byPrefix.account.id, 'github-work')
await rejects(() => call({ action: 'code', account: 'github' }), 'ambiguous')
await rejects(() => call({ action: 'code', account: 'nope' }), 'no TOTP account matches')

// uri and secret reveal provisioning material with a warning.
const revealedUri = clean(tool, await call({ action: 'uri', account: 'spacey' }))
checks += 1
assert.equal(revealedUri.uri, 'otpauth://totp/spacey?secret=JBSWY3DPEHPK3PXP')
checks += 1
assert.match(revealedUri.text, /treat it as a secret/u)
const revealed = clean(tool, await call({ action: 'secret', account: 'spacey' }))
checks += 1
assert.equal(revealed.secret, 'JBSWY3DPEHPK3PXP')
checks += 1
assert.match(revealed.text, /treat it as a secret/u)

// verify accepts the live code, tolerates one step of drift, and refuses the rest.
const live = await call({ action: 'code', account: 'spacey' })
const verdict = clean(tool, await call({ action: 'verify', account: 'spacey', code: live.code }))
checks += 1
assert.equal(verdict.valid, true)
checks += 1
assert.equal(verdict.drift, 0)
checks += 1
const spaced2 = live.code.slice(0, 3) + ' ' + live.code.slice(3)
checks += 1
assert.equal((await call({ action: 'verify', account: 'spacey', code: spaced2 })).valid, true, 'a spaced code still verifies')
const wrong = String((Number(live.code) + 1) % 1_000_000).padStart(6, '0')
const rejected = clean(tool, await call({ action: 'verify', account: 'spacey', code: wrong }))
checks += 1
assert.equal(rejected.valid, false)
checks += 1
assert.equal('drift' in rejected, false, 'an invalid verdict carries no drift')
checks += 1
assert.equal((await call({ action: 'verify', account: 'spacey', code: 'abcdef' })).valid, false)
await rejects(() => call({ action: 'verify', account: 'spacey' }), 'needs the code to check')

// A cancelled call stops before touching the store.
await rejects(() => call({ action: 'list' }, { signal: { aborted: true } }), 'cancelled')

// remove deletes exactly one account.
const removed = clean(tool, await call({ action: 'remove', account: 'spacey' }))
checks += 1
assert.equal(removed.account.id, 'spacey')
checks += 1
assert.equal(records.has('dsh-google-authenticator/spacey'), false)
await rejects(() => call({ action: 'code', account: 'spacey' }), 'no TOTP account matches')

// maxAccounts is enforced from configuration.
const limited = mount({ maxAccounts: 1 })
await limited.tool.execute({ action: 'add', account: 'first', generate: true })
await rejects(() => limited.tool.execute({ action: 'add', account: 'second', generate: true }), 'at most 1 accounts')

// Digits and period from configuration become the defaults for new accounts.
const configured = mount({ defaultDigits: 8, defaultPeriod: 60 })
const configuredAdd = await configured.tool.execute({ action: 'add', account: 'conf', generate: true })
checks += 1
assert.equal(configuredAdd.account.digits, 8)
checks += 1
assert.equal(configuredAdd.account.period, 60)
const configuredCode = await configured.tool.execute({ action: 'code', account: 'conf' })
checks += 1
assert.equal(configuredCode.code.length, 8)

// The panel API, on its own store so the counts below stay exact.
const panel = mount()
const emptyList = await post(panel.routes, 'list', {})
checks += 1
assert.equal(emptyList.status, 200)
checks += 1
assert.equal(emptyList.json.ok, true)
checks += 1
assert.deepEqual(emptyList.json.value.accounts, [])
checks += 1
assert.deepEqual(emptyList.json.value.settings,
  { defaultDigits: 6, defaultPeriod: 30, driftWindow: 1, maxAccounts: 25 })

const added2 = await post(panel.routes, 'add', { account: 'mail', secret: 'JBSWY3DPEHPK3PXP', issuer: 'Example', digits: 8 })
checks += 1
assert.equal(added2.status, 200)
checks += 1
assert.equal(added2.json.value.account.id, 'mail')
checks += 1
assert.equal(added2.json.value.generated, false)
checks += 1
assert.equal('secret' in added2.json.value, false, 'a supplied secret is never echoed back')

const minted = await post(panel.routes, 'add', { account: 'phone', generate: true, issuer: 'Example' })
checks += 1
assert.equal(minted.status, 200)
checks += 1
assert.equal(minted.json.value.generated, true)
checks += 1
assert.match(minted.json.value.secret, /^[A-Z2-7]{32}$/u)
checks += 1
assert.match(minted.json.value.uri, /^otpauth:\/\/totp\/Example%3Aphone\?secret=/u)

const listedPanel = await post(panel.routes, 'list', {})
checks += 1
assert.equal(listedPanel.json.value.accounts.length, 2)
checks += 1
const mailRow = listedPanel.json.value.accounts.find((row) => row.id === 'mail')
checks += 1
assert.equal(mailRow.code, totp('JBSWY3DPEHPK3PXP', { digits: 8, period: 30, algorithm: 'SHA1' }).code)
checks += 1
assert.equal(JSON.stringify(listedPanel.json).includes(minted.json.value.secret), false, 'list never echoes a secret')

const revealedPanel = await post(panel.routes, 'reveal', { account: 'mail' })
checks += 1
assert.equal(revealedPanel.status, 200)
checks += 1
assert.equal(revealedPanel.json.value.secret, 'JBSWY3DPEHPK3PXP')
checks += 1
assert.equal(revealedPanel.json.value.uri, 'otpauth://totp/Example%3Amail?secret=JBSWY3DPEHPK3PXP&issuer=Example&digits=8')

// Failures come back as a 400 envelope, not a thrown error.
const badAdd = await post(panel.routes, 'add', { account: 'x' })
checks += 1
assert.equal(badAdd.status, 400)
checks += 1
assert.equal(badAdd.json.ok, false)
checks += 1
assert.match(badAdd.json.error.message, /needs a base32 secret/u)
const missing = await post(panel.routes, 'remove', { account: 'nope' })
checks += 1
assert.equal(missing.status, 400)
checks += 1
assert.match(missing.json.error.message, /no TOTP account matches/u)
const unknownMethod = await post(panel.routes, 'frobnicate', {})
checks += 1
assert.equal(unknownMethod.status, 404)
checks += 1
assert.equal(unknownMethod.json.error.code, 'no-such-method')

// Admission is declared to the WebServer: the panel route needs a live
// browser credential (checked before the handler runs), and the external API
// is anonymous at the WebServer layer because it carries its own bearer token.
checks += 1
assert.equal(panel.routes.find((route) => route.path === API_PATH).auth, 'required')
checks += 1
assert.equal(panel.routes.find((route) => route.path === EXTERNAL_API_PATH).auth, 'anonymous')
const wrongVerb = await post(panel.routes, 'list', {}, { method: 'GET' })
checks += 1
assert.equal(wrongVerb.status, 405)

const removedCommand = await post(panel.routes, 'remove', { account: 'mail' })
checks += 1
assert.equal(removedCommand.status, 200)
checks += 1
assert.equal(removedCommand.json.value.account.id, 'mail')
checks += 1
assert.equal(panel.records.has('dsh-google-authenticator/mail'), false)

// ---------------------------------------------------------------------------
// The external API: bearer tokens minted by the tool, read-only GET endpoints.
// ---------------------------------------------------------------------------
const ext = mount()
const extCall = (args) => ext.tool.execute(args)

// No token yet: every request is refused with 401, whatever it asks for.
const noHeader = await external(ext.routes, '/codes')
checks += 1
assert.equal(noHeader.status, 401)
checks += 1
assert.equal(noHeader.json.error.code, 'unauthorized')
checks += 1
assert.match(noHeader.json.error.message, /Authorization header/u)
const badHeader = await external(ext.routes, '/codes', { headers: { authorization: 'Basic abc' } })
checks += 1
assert.equal(badHeader.status, 401)
const emptyTokens = clean(ext.tool, await extCall({ action: 'api-token-list' }))
checks += 1
assert.deepEqual(emptyTokens.tokens, [])
checks += 1
assert.match(emptyTokens.text, /No API tokens/u)
await rejects(() => extCall({ action: 'api-token-remove', name: 'default' }), 'no API token is stored')

// Minting a token: the plaintext is shown once, only the hash is stored.
const mintedToken = clean(ext.tool, await extCall({ action: 'api-token-add' }))
checks += 1
assert.equal(mintedToken.tokenId, 'default', 'an unnamed token defaults to "default"')
checks += 1
assert.match(mintedToken.token, /^ga_[0-9a-f]{64}$/u, 'a token is ga_ plus 256 bits of hex')
checks += 1
assert.match(mintedToken.text, /shown once/u)
const tokenRecord = ext.records.get('dsh-google-authenticator/api-default')
checks += 1
assert.ok(tokenRecord !== undefined, 'the token is one credential record')
checks += 1
assert.equal(tokenRecord.kind, 'grant')
checks += 1
assert.equal(tokenRecord.payload.name, 'default')
checks += 1
assert.match(tokenRecord.payload.hash, /^[0-9a-f]{64}$/u, 'the stored hash is SHA-256 hex')
checks += 1
assert.equal(JSON.stringify([...ext.records.values()]).includes(mintedToken.token), false,
  'the plaintext token is never stored')
await rejects(() => extCall({ action: 'api-token-add' }), 'already exists')

// A token name that would collide with an account id is refused.
await rejects(() => extCall({ action: 'api-token-add', name: 'acct-something' }), 'collides')

// Unknown and revoked tokens are indistinguishable from outside: both 401.
const wrongToken = await external(ext.routes, '/codes', { token: `ga_${'0'.repeat(64)}` })
checks += 1
assert.equal(wrongToken.status, 401)
checks += 1
assert.match(wrongToken.json.error.message, /unknown or revoked/u)

// With the token: an empty store lists cleanly, and secrets never appear.
await extCall({ action: 'add', account: 'GitHub', secret: 'JBSWY3DPEHPK3PXP', issuer: 'Example' })
await extCall({ action: 'add', account: '例子', generate: true })
const extAccounts = await external(ext.routes, '/accounts', { token: mintedToken.token })
checks += 1
assert.equal(extAccounts.status, 200)
checks += 1
assert.equal(extAccounts.json.ok, true)
checks += 1
assert.equal(extAccounts.json.value.accounts.length, 2)
checks += 1
assert.deepEqual(extAccounts.json.value.accounts.map((row) => row.id).sort(), ['github', ...extAccounts.json.value.accounts.filter((r) => r.id.startsWith('acct-')).map((r) => r.id)].sort())
checks += 1
assert.equal(extAccounts.json.value.accounts.filter((row) => /^acct-[0-9a-f]{16}$/u.test(row.id)).length, 1,
  'the Chinese account keeps its digest id')
checks += 1
assert.equal('code' in extAccounts.json.value.accounts[0], false, '/accounts carries no codes')
const extCodes = await external(ext.routes, '/codes', { token: mintedToken.token })
checks += 1
assert.equal(extCodes.status, 200)
checks += 1
const githubRow = extCodes.json.value.accounts.find((row) => row.id === 'github')
checks += 1
assert.equal(githubRow.code, totp('JBSWY3DPEHPK3PXP', { digits: 6, period: 30, algorithm: 'SHA1' }).code)
checks += 1
assert.ok(githubRow.remaining >= 1 && githubRow.remaining <= 30)
checks += 1
assert.equal(JSON.stringify(extCodes.json).includes('JBSWY3DPEHPK3PXP'), false, 'the external API never echoes a secret')

// One account by id, by label, by unique prefix — and URL-encoded names.
const byId = await external(ext.routes, '/codes/github', { token: mintedToken.token })
checks += 1
assert.equal(byId.status, 200)
checks += 1
assert.equal(byId.json.value.code, githubRow.code)
checks += 1
assert.equal(byId.json.value.account.id, 'github')
const byEncodedLabel = await external(ext.routes, `/codes/${encodeURIComponent('例子')}`, { token: mintedToken.token })
checks += 1
assert.equal(byEncodedLabel.status, 200)
checks += 1
assert.equal(byEncodedLabel.json.value.account.label, '例子')
const unknownAccount = await external(ext.routes, '/codes/nope', { token: mintedToken.token })
checks += 1
assert.equal(unknownAccount.status, 400)
checks += 1
assert.match(unknownAccount.json.error.message, /no TOTP account matches/u)

// verify over query parameters.
const liveExt = await external(ext.routes, '/codes/github', { token: mintedToken.token })
const verifiedExt = await external(ext.routes, `/verify?account=github&code=${liveExt.json.value.code}`, { token: mintedToken.token })
checks += 1
assert.equal(verifiedExt.status, 200)
checks += 1
assert.equal(verifiedExt.json.value.valid, true)
checks += 1
assert.equal(verifiedExt.json.value.drift, 0)
const wrongExt = String((Number(liveExt.json.value.code) + 1) % 1_000_000).padStart(6, '0')
const rejectedExt = await external(ext.routes, `/verify?account=github&code=${wrongExt}`, { token: mintedToken.token })
checks += 1
assert.equal(rejectedExt.status, 200, 'an invalid code is a verdict, not an error')
checks += 1
assert.equal(rejectedExt.json.value.valid, false)
const missingParams = await external(ext.routes, '/verify?account=github', { token: mintedToken.token })
checks += 1
assert.equal(missingParams.status, 400)
checks += 1
assert.match(missingParams.json.error.message, /query parameters/u)

// The API is read-only and its endpoint set is closed.
const wrongVerbExt = await external(ext.routes, '/codes', { token: mintedToken.token, method: 'POST' })
checks += 1
assert.equal(wrongVerbExt.status, 405)
checks += 1
assert.equal(wrongVerbExt.json.error.code, 'method-error')
const unknownEndpoint = await external(ext.routes, '/secrets/github', { token: mintedToken.token })
checks += 1
assert.equal(unknownEndpoint.status, 404)
checks += 1
assert.equal(unknownEndpoint.json.error.code, 'no-such-endpoint')
const bareRoot = await external(ext.routes, '', { token: mintedToken.token })
checks += 1
assert.equal(bareRoot.status, 404)

// Successful authentication stamps lastUsedAt, visible in api-token-list.
const listedTokens = clean(ext.tool, await extCall({ action: 'api-token-list' }))
checks += 1
assert.equal(listedTokens.tokens.length, 1)
checks += 1
assert.equal(listedTokens.tokens[0].id, 'default')
checks += 1
assert.ok(typeof listedTokens.tokens[0].lastUsedAt === 'string', 'usage is stamped')
checks += 1
assert.equal('hash' in listedTokens.tokens[0], false, 'the list never carries the hash')
checks += 1
assert.equal(JSON.stringify(listedTokens).includes(mintedToken.token), false, 'the list never carries the token')

// Revocation takes effect on the very next request.
const revoked = clean(ext.tool, await extCall({ action: 'api-token-remove', name: 'default' }))
checks += 1
assert.equal(revoked.tokenId, 'default')
checks += 1
assert.equal(ext.records.has('dsh-google-authenticator/api-default'), false)
const afterRevoke = await external(ext.routes, '/codes', { token: mintedToken.token })
checks += 1
assert.equal(afterRevoke.status, 401)
checks += 1
assert.match(afterRevoke.json.error.message, /unknown or revoked/u)

// A named token can also be revoked by its id via the account parameter.
const namedToken = clean(ext.tool, await extCall({ action: 'api-token-add', name: 'CI Script' }))
checks += 1
assert.equal(namedToken.tokenId, 'ci-script')
const namedOk = await external(ext.routes, '/codes', { token: namedToken.token })
checks += 1
assert.equal(namedOk.status, 200)
await extCall({ action: 'api-token-remove', account: 'ci-script' })
const namedGone = await external(ext.routes, '/codes', { token: namedToken.token })
checks += 1
assert.equal(namedGone.status, 401)

// The token cap is enforced.
const capped = mount()
for (let index = 0; index < MAX_TOKENS; index += 1) {
  await capped.tool.execute({ action: 'api-token-add', name: `worker-${index}` })
}
await rejects(() => capped.tool.execute({ action: 'api-token-add', name: 'one-too-many' }), `at most ${MAX_TOKENS} API tokens`)

process.stdout.write(`service: ${checks} checks passed\n`)
