/**
 * RFC 4226 / RFC 6238 conformance for `lib/totp.js`, plus the base32 and
 * provisioning-URI edges the plugin depends on. Run with `npm test`.
 */

import assert from 'node:assert/strict'
import {
  DIGITS, PERIODS, TotpError, counterBuffer, decodeBase32, groupCode, hotp,
  normalizeAlgorithm, normalizeSecret, otpauthUri, parseOtpauthUri, randomSecret,
  slugify, toBase32, totp, verifyTotp,
} from '../lib/totp.js'

let checks = 0

/** Assert that `run` throws a TotpError whose message contains `fragment`. */
function fails(run, fragment) {
  checks += 1
  assert.throws(run, (error) => {
    assert.ok(error instanceof TotpError, `expected TotpError, got ${error?.name}`)
    assert.match(error.message, new RegExp(fragment, 'u'))
    return true
  })
}

/** Compare one HOTP value, with the secrets RFC 6238 specifies. */
function vector(secret, counter, digits, algorithm, expected) {
  checks += 1
  assert.equal(hotp(secret, counter, { digits, algorithm }), expected,
    `hotp(${algorithm}, counter=${counter}) should be ${expected}`)
}

const SEEDS = {
  SHA1: Buffer.from('12345678901234567890', 'ascii'),
  SHA256: Buffer.from('12345678901234567890123456789012', 'ascii'),
  SHA512: Buffer.from('1234567890123456789012345678901234567890123456789012345678901234', 'ascii'),
}

// RFC 4226 appendix D: the reference HOTP sequence, secret "12345678901234567890".
const HOTP_SEQUENCE = [
  '755224', '287082', '359152', '969429', '338314',
  '254676', '287922', '162583', '399871', '520489',
]
HOTP_SEQUENCE.forEach((expected, counter) => vector(SEEDS.SHA1, counter, 6, 'SHA1', expected))

// RFC 6238 appendix B: 8-digit TOTP vectors at the published instants.
const RFC6238 = [
  [59, '94287082', '46119246', '90693936'],
  [1111111109, '07081804', '68084774', '25091201'],
  [1111111111, '14050471', '67062674', '99943326'],
  [1234567890, '89005924', '91819424', '93441116'],
  [2000000000, '69279037', '90698825', '38618901'],
  [20000000000, '65353130', '77737706', '47863826'],
]
for (const [seconds, sha1, sha256, sha512] of RFC6238) {
  const counter = Math.floor(seconds / 30)
  vector(SEEDS.SHA1, counter, 8, 'SHA1', sha1)
  vector(SEEDS.SHA256, counter, 8, 'SHA256', sha256)
  vector(SEEDS.SHA512, counter, 8, 'SHA512', sha512)
}

// The same secret travels as base32 in the real world, and must agree byte for byte.
checks += 1
assert.equal(hotp(toBase32(SEEDS.SHA1), 1, { digits: 6 }), '287082')

// Counter encoding is the 8-byte big-endian block.
checks += 1
assert.deepEqual(counterBuffer(1), Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]))
checks += 1
assert.equal(counterBuffer(2n ** 40n).length, 8)
fails(() => counterBuffer(-1), 'must not be negative')

// base32 round-trips, and normalization absorbs how services paste secrets.
const secret = randomSecret()
checks += 1
assert.equal(toBase32(decodeBase32(secret)), secret)
checks += 1
assert.equal(normalizeSecret(` ${secret.toLowerCase().replace(/(.{4})/gu, '$1 ')} `), secret)
checks += 1
assert.equal(normalizeSecret(`${secret}====`), secret)
checks += 1
assert.equal(decodeBase32(secret).length, 20, 'a minted secret is 160 bits like Google Authenticator\'s')
fails(() => normalizeSecret('not-base32!'), 'base32')
fails(() => normalizeSecret(''), 'secret')

// totp() reports the step facts a countdown needs.
const now = 1_234_567_890_000
const current = totp(SEEDS.SHA1, { now, algorithm: 'SHA1', digits: 8 })
checks += 1
assert.equal(current.code, '89005924')
checks += 1
assert.equal(current.counter, Math.floor(1234567890 / 30))
checks += 1
assert.equal(current.remaining, 30 - (1234567890 % 30))
checks += 1
assert.equal(current.expiresAt, (current.counter + 1) * 30_000)
checks += 1
assert.equal(totp(SEEDS.SHA1, { now }).code.length, 6)
checks += 1
assert.notEqual(totp(SEEDS.SHA1, { now, digits: 6 }).code, totp(SEEDS.SHA1, { now, digits: 8 }).code)

// Verification: the current code, the neighbouring steps, nothing further out.
checks += 1
assert.deepEqual(verifyTotp(SEEDS.SHA1, current.code, { now, digits: 8 }), { valid: true, drift: 0 })
checks += 1
assert.equal(verifyTotp(SEEDS.SHA1, current.code, { now: now + 30_000, digits: 8, drift: 1 }).valid, true)
checks += 1
assert.equal(verifyTotp(SEEDS.SHA1, current.code, { now: now + 30_000, digits: 8, drift: 0 }).valid, false)
checks += 1
assert.equal(verifyTotp(SEEDS.SHA1, current.code, { now: now + 90_000, digits: 8, drift: 1 }).valid, false)
checks += 1
assert.equal(verifyTotp(SEEDS.SHA1, '00000000', { now, digits: 8, drift: 2 }).valid, false)
checks += 1
assert.equal(verifyTotp(SEEDS.SHA1, 'astrology', { now }).valid, false, 'non-digits are rejected')
checks += 1
assert.equal(verifyTotp(SEEDS.SHA1, groupCode(current.code), { now, digits: 8 }).valid, true,
  'a code typed with the display space still verifies')

// Algorithms and digits are normalized, and nonsense is refused.
checks += 1
assert.equal(normalizeAlgorithm('sha256'), 'SHA256')
checks += 1
assert.equal(normalizeAlgorithm(undefined), 'SHA1')
fails(() => normalizeAlgorithm('md5'), 'algorithm')
checks += 1
assert.deepEqual(DIGITS, [6, 8])
checks += 1
assert.deepEqual(PERIODS, [30, 60])

// Provisioning URI round-trip: defaults omitted, everything else preserved.
const account = {
  label: 'ada@example.com', issuer: 'Example', secret: randomSecret(),
  algorithm: 'SHA256', digits: 8, period: 60,
}
const uri = otpauthUri(account)
checks += 1
assert.match(uri, /^otpauth:\/\/totp\/Example%3Aada%40example\.com\?/u)
checks += 1
assert.match(uri, /algorithm=SHA256/u)
checks += 1
assert.match(uri, /digits=8/u)
checks += 1
assert.match(uri, /period=60/u)
checks += 1
assert.deepEqual(parseOtpauthUri(uri), {
  label: 'ada@example.com', issuer: 'Example', secret: account.secret,
  algorithm: 'SHA256', digits: 8, period: 60,
})
const plain = otpauthUri({ label: 'github', issuer: undefined, secret: account.secret })
checks += 1
assert.equal(plain.includes('algorithm='), false, 'defaults stay out of the URI')
checks += 1
assert.deepEqual(parseOtpauthUri(plain), {
  label: 'github', issuer: undefined, secret: account.secret,
  algorithm: 'SHA1', digits: 6, period: 30,
})
checks += 1
assert.equal(parseOtpauthUri('otpauth://totp/Big:ada?secret=jbsw y3dp ehpk 3pxp&issuer=Big').issuer, 'Big')
fails(() => parseOtpauthUri('https://example.com'), 'not an otpauth')
fails(() => parseOtpauthUri('otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP'), 'totp')
fails(() => parseOtpauthUri('otpauth://totp/x'), 'secret parameter')
fails(() => parseOtpauthUri('nonsense'), 'not a valid')

// Credential-record ids: the key grammar is lowercase hyphenated.
checks += 1
assert.equal(slugify('GitHub'), 'github')
checks += 1
assert.equal(slugify('Ada  Lovelace / Example'), 'ada-lovelace-example')
checks += 1
assert.match(slugify('例子'), /^acct-[0-9a-f]{16}$/u, 'a name with no ASCII still yields an id')
checks += 1
assert.equal(slugify('例子'), slugify('例子'), 'the digest fallback is stable')
checks += 1
assert.notEqual(slugify('例子'), slugify('邮件'), 'distinct names keep distinct ids')
checks += 1
assert.equal(slugify('   '), '', 'a blank name yields no id')
checks += 1
assert.equal(slugify('2FA'), 'a-2fa', 'an id must start with a letter')
checks += 1
assert.ok(slugify('x'.repeat(80)).length <= 40)

// Display helper.
checks += 1
assert.equal(groupCode('123456'), '123 456')
checks += 1
assert.equal(groupCode('12345678'), '1234 5678')

process.stdout.write(`totp: ${checks} checks passed\n`)
