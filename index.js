/**
 * `dsh-google-authenticator` — Google Authenticator (RFC 6238 TOTP) as a DSH
 * panel, so no browser extension and no phone are needed while coding.
 *
 * Three surfaces, one implementation (`lib/service.js`):
 * - the left-sidebar panel (`client/client.js`) for the person using the GUI;
 * - the `authenticator` tool, so an agent can list codes, enroll accounts and
 *   check a code the user read out;
 * - the read-only external API (`lib/external.js`) at
 *   `/dsh-google-authenticator/v1`, so other applications can fetch live codes
 *   with a bearer token instead of a browser session.
 *
 * The panel's data rides one fenced HTTP route (`lib/api.js`), because a panel
 * has no session binding and therefore no Remote surface. The external API is
 * a separate route with its own fence: `Authorization: Bearer <token>`, where
 * tokens are minted and revoked through the tool and stored only as SHA-256
 * hashes in credential records.
 *
 * Account secrets live in the durable credential store as one `grant` record
 * per account (scope = this plugin's bundle row name); they are never written
 * to the configuration, the workspace, or the session log.
 */

import z from '@deepseek-ai/schemastery'
import { API_PATH, createApiHandler } from './lib/api.js'
import { EXTERNAL_API_PATH, createExternalApi } from './lib/external.js'
import { createAuthenticator } from './lib/service.js'

/** Bundle row identity, used as the credential-record scope. */
export const name = 'google-authenticator'

export const inject = ['tools', 'credentials', 'webServer']

/** Row configuration. These are defaults and policy, never secrets. */
export const Config = z.object({
  defaultDigits: z.natural().min(6).max(8).default(6),
  defaultPeriod: z.natural().min(30).max(60).default(30),
  driftWindow: z.natural().min(0).max(10).default(1),
  maxAccounts: z.natural().min(1).max(200).default(25),
})

/** Account facts safe to return in tool output (never the secret). */
const ACCOUNT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string' },
    label: { type: 'string' },
    issuer: { type: 'string' },
    algorithm: { type: 'string' },
    digits: { type: 'integer' },
    period: { type: 'integer' },
  },
  required: ['id', 'algorithm', 'digits', 'period'],
}

/** One account plus the code that is valid right now. */
const ROW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ...ACCOUNT_SCHEMA.properties,
    code: { type: 'string' },
    remaining: { type: 'integer' },
  },
  required: [...ACCOUNT_SCHEMA.required, 'code', 'remaining'],
}

/** One stored API token's public facts (never the token or its hash). */
const TOKEN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    createdAt: { type: 'string' },
    lastUsedAt: { type: 'string' },
  },
  required: ['id', 'name'],
}

const DESCRIPTION = [
  'Read and manage the user\'s own Google Authenticator (TOTP) accounts.',
  'Actions:',
  '- list: every stored account with the code valid right now.',
  '- code: one account\'s current code (account may be an id, a label, or a unique id prefix).',
  '- add: enroll an account from a base32 secret, from an otpauth:// URI, or with generate:true to mint a brand-new secret; the new secret and its provisioning URI are returned exactly once.',
  '- remove: delete one account.',
  '- uri / secret: reveal the provisioning material of an existing account when the user adds a new device.',
  '- verify: check a code the user read out, allowing the configured clock drift.',
  '- api-token-add: mint a bearer token for the read-only external HTTP API (GET /dsh-google-authenticator/v1/...); the plaintext token is returned exactly once.',
  '- api-token-list: every stored API token (id, name, timestamps — never the token).',
  '- api-token-remove: revoke one API token by id or name; it stops working immediately.',
  'Codes rotate every 30 seconds (unless the account says otherwise), so share a code immediately and never cache it.',
  'The stored secrets are credentials: do not copy them into files, configuration, or messages beyond what the user explicitly asked for.',
].join('\n')

const PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {
    action: {
      type: 'string',
      enum: ['list', 'code', 'add', 'remove', 'uri', 'secret', 'verify',
        'api-token-add', 'api-token-list', 'api-token-remove'],
      description: 'What to do. See the tool description for each action.',
    },
    account: {
      type: 'string',
      description: 'Account reference: its id, its label, or a unique id prefix. Required by every account action except list and add; for api-token-remove it may reference a token instead.',
    },
    name: {
      type: 'string',
      description: 'For api-token-add: a human name for the token (defaults to "default"). For api-token-remove: the token id or name to revoke.',
    },
    secret: {
      type: 'string',
      description: 'For add: the base32 shared secret, or a full otpauth:// URI. Omit together with generate:true to mint a new secret.',
    },
    label: {
      type: 'string',
      description: 'For add: the account name shown inside the authenticator app (defaults to the account argument).',
    },
    issuer: {
      type: 'string',
      description: 'For add: the service or organization the account belongs to.',
    },
    algorithm: {
      type: 'string',
      enum: ['SHA1', 'SHA256', 'SHA512'],
      description: 'For add: the HMAC algorithm. Defaults to SHA1, which nearly every service uses.',
    },
    digits: {
      type: 'integer',
      enum: [6, 8],
      description: 'For add: the code length. Defaults to the configured default (6).',
    },
    period: {
      type: 'integer',
      enum: [30, 60],
      description: 'For add: the rotation period in seconds. Defaults to the configured default (30).',
    },
    generate: {
      type: 'boolean',
      description: 'For add: mint a fresh random secret instead of supplying one, and return it with its provisioning URI.',
    },
    overwrite: {
      type: 'boolean',
      description: 'For add: replace the account if it already exists (otherwise add refuses and says so).',
    },
    code: {
      type: 'string',
      description: 'For verify: the code to check, with or without spaces.',
    },
  },
  required: ['action'],
}

const OUTPUT = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      action: { type: 'string' },
      text: { type: 'string' },
      account: ACCOUNT_SCHEMA,
      accounts: { type: 'array', items: ROW_SCHEMA },
      code: { type: 'string' },
      remaining: { type: 'integer' },
      valid: { type: 'boolean' },
      drift: { type: 'integer' },
      created: { type: 'boolean' },
      generated: { type: 'boolean' },
      secret: { type: 'string' },
      uri: { type: 'string' },
      tokenId: { type: 'string' },
      token: { type: 'string' },
      tokens: { type: 'array', items: TOKEN_SCHEMA },
    },
    required: ['ok', 'action', 'text'],
  },
  render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
}

/**
 * Register the panel's data route and the tool.
 * @param ctx - registrant context carrying the tool, credential and webserver services.
 * @param config - this row's configuration.
 */
export function apply(ctx, config) {
  const authenticator = createAuthenticator(ctx, config)

  // The panel route needs a live browser credential. WebServer admission
  // (`auth: 'required'`, the default) checks both the connection's Host/Origin
  // trust fence and the browser credential before the handler runs; the
  // handler therefore sees only admitted requests and carries no fence of its
  // own (the old `connection.requestRejection` check is gone from DSH).
  const handler = createApiHandler(authenticator)
  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: API_PATH, auth: 'required', handler }),
    'dsh-google-authenticator: panel api',
  )

  // The external read-only API has its own fence: a bearer token, not a
  // browser credential. It is declared anonymous at the WebServer layer so
  // non-browser clients (no login cookie) can reach it; Connection still
  // applies its Host/Origin source check to anonymous routes, and the handler
  // below requires `Authorization: Bearer <token>` before any data. Its token
  // surface is attached to the service so the tool's api-token-* actions can
  // mint, list and revoke tokens.
  const external = createExternalApi(ctx, authenticator)
  authenticator.attachApiTokens(external.tokens)
  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: EXTERNAL_API_PATH, auth: 'anonymous', handler: external.handler }),
    'dsh-google-authenticator: external api',
  )

  ctx.tools.register({
    name: 'authenticator',
    description: DESCRIPTION,
    parameters: PARAMETERS,
    output: OUTPUT,
    async execute(args, exec) {
      if (exec?.signal?.aborted) throw new Error('cancelled')
      return await authenticator.run(args)
    },
  })
}
