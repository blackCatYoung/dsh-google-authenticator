/**
 * Account persistence on top of the DSH credential seam.
 *
 * A TOTP shared secret is a secret, so it never travels through configuration:
 * each account is one credential *record* owned by this plugin, whose payload
 * is the account's own JSON. The scope segment is the registered bundle name,
 * which is what makes the records enumerable — and attributable — as this
 * plugin's.
 */

/** The credential-record scope this plugin owns. */
export const SCOPE = 'dsh-google-authenticator'

const PREFIX = `${SCOPE}/`

/**
 * Read and write TOTP accounts as credential records.
 * @param ctx - a Cordis context carrying the `credentials` service.
 * @returns The store.
 */
export function createStore(ctx) {
  const credentials = ctx.credentials
  const keyFor = (id) => `${PREFIX}${id}`

  /**
   * Read one account.
   * @param id - the record id (already slugified).
   * @returns The account, or `undefined` when nothing usable is stored.
   */
  async function read(id) {
    const record = await credentials.readRecord(keyFor(id))
    if (!record || record.kind !== 'grant') return undefined
    const payload = record.payload
    if (typeof payload !== 'object' || payload === null) return undefined
    const secret = payload.secret
    if (typeof secret !== 'string' || secret === '') return undefined
    return {
      id,
      label: typeof payload.label === 'string' && payload.label !== '' ? payload.label : id,
      issuer: typeof payload.issuer === 'string' && payload.issuer !== '' ? payload.issuer : undefined,
      secret,
      algorithm: typeof payload.algorithm === 'string' ? payload.algorithm : 'SHA1',
      digits: Number.isInteger(payload.digits) ? payload.digits : 6,
      period: Number.isInteger(payload.period) ? payload.period : 30,
      createdAt: typeof payload.createdAt === 'string' ? payload.createdAt : undefined,
      updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : undefined,
    }
  }

  return {
    /** The record scope this store owns. */
    scope: SCOPE,

    /**
     * List every stored account, ordered by id.
     * @returns Every readable account.
     */
    async list() {
      const entries = await credentials.listRecords()
      const ids = entries
        .map((entry) => String(entry.key))
        .filter((key) => key.startsWith(PREFIX))
        .map((key) => key.slice(PREFIX.length))
      const accounts = []
      for (const id of ids) {
        const account = await read(id)
        if (account) accounts.push(account)
      }
      return accounts.sort((left, right) => left.id.localeCompare(right.id))
    },

    /** {@link read} */
    read,

    /**
     * Write one account, replacing any record already stored under its id.
     *
     * The credential provider admits only values JSON can spell, so optional
     * fields are omitted rather than written as `undefined` — an absent issuer
     * must not fail the write.
     * @param account - the account to store.
     */
    async write(account) {
      const payload = {}
      const fields = ['label', 'issuer', 'secret', 'algorithm', 'digits', 'period', 'createdAt', 'updatedAt']
      for (const field of fields) {
        if (account[field] !== undefined) payload[field] = account[field]
      }
      await credentials.modifyRecord(keyFor(account.id), async () => ({ kind: 'grant', payload }))
    },

    /**
     * Delete one account.
     * @param id - the record id.
     */
    async remove(id) {
      await credentials.deleteRecord(keyFor(id))
    },
  }
}
