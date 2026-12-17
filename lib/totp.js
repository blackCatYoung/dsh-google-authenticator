/**
 * RFC 4226 (HOTP) / RFC 6238 (TOTP) primitives, the base32 codec, and the
 * `otpauth://` provisioning format Google Authenticator reads.
 *
 * Pure: the only import is `node:crypto`, so the engine is unit-testable
 * without a Harness installation.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const BASE32_VALUE = new Map([...BASE32_ALPHABET].map((char, index) => [char, index]))

export const ALGORITHMS = ['SHA1', 'SHA256', 'SHA512']
export const DIGITS = [6, 8]
export const PERIODS = [30, 60]
export const DEFAULT_ALGORITHM = 'SHA1'
export const DEFAULT_DIGITS = 6
export const DEFAULT_PERIOD = 30

/** An invalid secret, account option, or provisioning URI. */
export class TotpError extends Error {
  constructor(message) {
    super(message)
    this.name = 'TotpError'
  }
}

/**
 * Upper-case and validate an HMAC algorithm name.
 * @param value - candidate algorithm, any case.
 * @returns One of {@link ALGORITHMS}.
 */
export function normalizeAlgorithm(value) {
  const algorithm = String(value ?? DEFAULT_ALGORITHM).trim().toUpperCase()
  if (!ALGORITHMS.includes(algorithm)) {
    throw new TotpError(`algorithm must be one of ${ALGORITHMS.join(', ')} (got "${String(value)}")`)
  }
  return algorithm
}

/**
 * Canonicalize a base32 secret: drop the separators humans paste, fold case,
 * and remove RFC 4648 padding.
 * @param input - raw base32 text.
 * @returns The canonical unpadded upper-case secret.
 */
export function normalizeSecret(input) {
  if (typeof input !== 'string') throw new TotpError('secret must be a string')
  const cleaned = input.replace(/[\s-]/g, '').replace(/=+$/u, '').toUpperCase()
  if (cleaned === '') throw new TotpError('secret is empty')
  for (const char of cleaned) {
    if (!BASE32_VALUE.has(char)) {
      throw new TotpError(`secret contains a character that is not base32: ${JSON.stringify(char)}`)
    }
  }
  return cleaned
}

/**
 * Decode a base32 secret to key bytes.
 * @param input - raw or canonical base32 text.
 * @returns The decoded key.
 */
export function decodeBase32(input) {
  const secret = normalizeSecret(input)
  const bytes = []
  let bits = 0
  let value = 0
  for (const char of secret) {
    value = ((value << 5) | BASE32_VALUE.get(char)) & 0xffff
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes.push((value >>> bits) & 0xff)
    }
  }
  if (bytes.length === 0) throw new TotpError('secret is too short to decode a key')
  return Buffer.from(bytes)
}

/**
 * Encode bytes as unpadded base32.
 * @param buffer - key bytes.
 * @returns The base32 text.
 */
export function toBase32(buffer) {
  let bits = 0
  let value = 0
  let output = ''
  for (const byte of buffer) {
    value = ((value << 8) | byte) & 0xffff
    bits += 8
    while (bits >= 5) {
      bits -= 5
      output += BASE32_ALPHABET[(value >>> bits) & 31]
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  return output
}

/**
 * Mint a fresh random secret, the same 160-bit size Google Authenticator's own
 * "add account" flow uses.
 * @param bytes - key length in bytes.
 * @returns The base32 secret.
 */
export function randomSecret(bytes = 20) {
  return toBase32(randomBytes(bytes))
}

/**
 * One HOTP counter as the 8-byte big-endian block RFC 4226 hashes.
 * @param counter - the counter value.
 * @returns The 8-byte block.
 */
export function counterBuffer(counter) {
  const value = BigInt(counter)
  if (value < 0n) throw new TotpError('counter must not be negative')
  const buffer = Buffer.alloc(8)
  buffer.writeBigUInt64BE(value)
  return buffer
}

/**
 * Compute one HOTP value (RFC 4226).
 * @param secret - base32 text, or raw key bytes.
 * @param counter - the moving factor.
 * @param options - `digits` and `algorithm`.
 * @returns The zero-padded code.
 */
export function hotp(secret, counter, options = {}) {
  const digits = options.digits ?? DEFAULT_DIGITS
  const algorithm = normalizeAlgorithm(options.algorithm)
  const key = Buffer.isBuffer(secret) ? secret : decodeBase32(secret)
  const digest = createHmac(algorithm === 'SHA256' ? 'sha256' : algorithm === 'SHA512' ? 'sha512' : 'sha1', key)
    .update(counterBuffer(counter))
    .digest()
  const offset = digest[digest.length - 1] & 0x0f
  const binary = ((digest[offset] & 0x7f) << 24)
    | ((digest[offset + 1] & 0xff) << 16)
    | ((digest[offset + 2] & 0xff) << 8)
    | (digest[offset + 3] & 0xff)
  return String(binary % 10 ** digits).padStart(digits, '0')
}

/**
 * Compute the TOTP value (RFC 6238) for an instant.
 * @param secret - base32 text, or raw key bytes.
 * @param options - `now` (ms), `period`, `digits`, `algorithm`.
 * @returns The code plus the step facts a UI needs to render a countdown.
 */
export function totp(secret, options = {}) {
  const period = options.period ?? DEFAULT_PERIOD
  const digits = options.digits ?? DEFAULT_DIGITS
  const algorithm = normalizeAlgorithm(options.algorithm)
  const seconds = Math.floor((options.now ?? Date.now()) / 1000)
  const counter = Math.floor(seconds / period)
  return {
    code: hotp(secret, counter, { digits, algorithm }),
    counter,
    period,
    digits,
    algorithm,
    remaining: period - (seconds % period),
    expiresAt: (counter + 1) * period * 1000,
  }
}

/**
 * Check a candidate code against one account, tolerating clock drift.
 * @param secret - base32 text, or raw key bytes.
 * @param candidate - the digits a human or service presented.
 * @param options - `now`, `period`, `digits`, `algorithm`, `drift` (steps each way).
 * @returns `{ valid }` and, on a match, which step offset matched.
 */
export function verifyTotp(secret, candidate, options = {}) {
  const digits = options.digits ?? DEFAULT_DIGITS
  const period = options.period ?? DEFAULT_PERIOD
  const algorithm = normalizeAlgorithm(options.algorithm)
  const drift = options.drift ?? 0
  const presented = String(candidate ?? '').replace(/[\s-]/g, '')
  if (!new RegExp(`^\\d{${digits}}$`, 'u').test(presented)) return { valid: false }
  const counter = Math.floor(Math.floor((options.now ?? Date.now()) / 1000) / period)
  const expected = Buffer.from(presented)
  // The current step first, then each neighbouring step out to the drift limit.
  for (let offset = 0; offset <= drift; offset += 1) {
    for (const step of offset === 0 ? [0] : [offset, -offset]) {
      const actual = Buffer.from(hotp(secret, counter + step, { digits, algorithm }))
      if (actual.length === expected.length && timingSafeEqual(actual, expected)) {
        return { valid: true, drift: step }
      }
    }
  }
  return { valid: false }
}

/**
 * Render a code the way the Google Authenticator app does.
 * @param code - the numeric code.
 * @returns The code with a space between its halves.
 */
export function groupCode(code) {
  const text = String(code)
  const half = Math.floor(text.length / 2)
  return `${text.slice(0, half)} ${text.slice(half)}`
}

/**
 * Derive a credential-record id from a human name. Record keys accept only
 * lowercase hyphenated segments, so this is the one place that grammar is met.
 *
 * The name is a label for a human, not an address, so a name the grammar cannot
 * spell — a Chinese one, an emoji, punctuation — must NOT be rejected. The
 * ASCII spelling is used when it survives, and otherwise a stable digest of the
 * original name is, which keeps ids distinct without changing the label.
 * @param value - a label, issuer, or explicit account name.
 * @returns The id, or `''` when there is no name at all.
 */
export function slugify(value) {
  const original = String(value ?? '').trim()
  if (original === '') return ''
  const slug = original
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/-{2,}/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 40)
    .replace(/-+$/gu, '')
  if (slug !== '') return /^[a-z]/u.test(slug) ? slug : `a-${slug}`
  // Nothing ASCII survived: fall back to a digest so the name still addresses a
  // record. Prefixed with a letter and kept short enough for the key grammar.
  const digest = createHash('sha256').update(original, 'utf8').digest('hex').slice(0, 16)
  return `acct-${digest}`
}

/**
 * Build the `otpauth://` provisioning URI Google Authenticator scans or reads.
 * @param account - label, issuer, secret, and step options.
 * @returns The provisioning URI.
 */
export function otpauthUri(account) {
  const algorithm = normalizeAlgorithm(account.algorithm)
  const digits = account.digits ?? DEFAULT_DIGITS
  const period = account.period ?? DEFAULT_PERIOD
  const name = account.issuer ? `${account.issuer}:${account.label}` : account.label
  const params = new URLSearchParams()
  params.set('secret', normalizeSecret(account.secret))
  if (account.issuer) params.set('issuer', account.issuer)
  if (algorithm !== DEFAULT_ALGORITHM) params.set('algorithm', algorithm)
  if (digits !== DEFAULT_DIGITS) params.set('digits', String(digits))
  if (period !== DEFAULT_PERIOD) params.set('period', String(period))
  return `otpauth://totp/${encodeURIComponent(name)}?${params.toString()}`
}

/**
 * Read a provisioning URI back into account fields, so an account can be
 * imported by pasting what a service showed on screen.
 * @param input - the `otpauth://` URI.
 * @returns Label, issuer, secret, and step options.
 */
export function parseOtpauthUri(input) {
  let url
  try {
    url = new URL(String(input).trim())
  } catch {
    throw new TotpError('that is not a valid otpauth:// URI')
  }
  if (url.protocol !== 'otpauth:') throw new TotpError('that is not an otpauth:// URI')
  const type = url.host.toLowerCase()
  if (type !== 'totp') throw new TotpError(`only otpauth://totp/ is supported (got otpauth://${url.host}/)`)
  const secret = url.searchParams.get('secret')
  if (secret === null || secret === '') throw new TotpError('that otpauth:// URI carries no secret parameter')
  let label = decodeURIComponent(url.pathname.replace(/^\//u, '')).trim()
  let issuer = (url.searchParams.get('issuer') ?? '').trim()
  const colon = label.indexOf(':')
  if (colon >= 0) {
    if (issuer === '') issuer = label.slice(0, colon).trim()
    label = label.slice(colon + 1).trim()
  }
  const digits = Number(url.searchParams.get('digits') ?? DEFAULT_DIGITS)
  const period = Number(url.searchParams.get('period') ?? DEFAULT_PERIOD)
  return {
    label: label || issuer || 'account',
    issuer: issuer || undefined,
    secret: normalizeSecret(secret),
    algorithm: normalizeAlgorithm(url.searchParams.get('algorithm') ?? DEFAULT_ALGORITHM),
    digits: DIGITS.includes(digits) ? digits : DEFAULT_DIGITS,
    period: Number.isFinite(period) && period >= 1 && period <= 600 ? Math.floor(period) : DEFAULT_PERIOD,
  }
}
