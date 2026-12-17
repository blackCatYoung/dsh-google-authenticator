/**
 * The client half, loaded the way the web shell loads it: as a lazy CJS-factory
 * registration on `window.__ModuleLoader__`, with `react` supplied from the
 * shell's static module table.
 *
 * The components are not rendered here (there is no DOM and no React runtime in
 * this package); what this test pins down is the module contract the shell
 * depends on — the bundle id, the exported `{ name, inject, apply }` face, and
 * the exact slot registrations that make the plugin appear in the left sidebar.
 */

import assert from 'node:assert/strict'

let checks = 0

/** A React stand-in: enough for module load, components never render here. */
const ReactStandIn = {
  createElement(type, props, ...children) {
    return { type, props: { ...(props ?? {}), children: children.length === 0 ? undefined : children } }
  },
  useCallback(fn) { return fn },
  useEffect() {},
  useLayoutEffect() {},
  useMemo(fn) { return fn() },
  useRef(value) { return { current: value } },
  useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
}

/** Execute the bundle file with the fake loader, returning its exports. */
async function load() {
  const registrations = []
  const previousWindow = globalThis.window
  globalThis.window = {
    __ModuleLoader__: {
      load(registration) { registrations.push(registration) },
    },
  }
  try {
    await import(`../client/client.js?t=${Date.now()}`)
  } finally {
    globalThis.window = previousWindow
  }
  checks += 1
  assert.equal(registrations.length, 1, 'the bundle registers exactly one module')
  const registration = registrations[0]
  checks += 1
  assert.equal(registration.id, 'dsh-google-authenticator', 'the id is the package name')
  checks += 1
  assert.equal(typeof registration.factory, 'function')
  const exported = registration.factory((specifier) => {
    checks += 1
    assert.equal(specifier, 'react', 'the bundle only requires the static table')
    return ReactStandIn
  })
  return exported
}

/** A client context that records slot registrations. */
function createClientContext() {
  const calls = { main: [], panellist: [], locale: [], effects: [] }
  const ctx = {
    effect(fn, label) {
      calls.effects.push(label)
      const dispose = fn()
      return dispose
    },
    locale: {
      register(ns, locale, dict) {
        calls.locale.push({ ns, locale, keys: Object.keys(dict).length })
        return () => {}
      },
      bind(ns) {
        return (key) => `${ns}:${key}`
      },
    },
    slots: {
      inject(name, fn) {
        calls.effects.push(`inject:${name}`)
        return fn()
      },
      register(options, component) {
        if (options.name === 'main') calls.main.push({ options, component })
        else calls.panellist.push({ options, component })
        return () => {}
      },
    },
  }
  return { ctx, calls }
}

const exported = await load()

checks += 1
assert.equal(exported.name, 'google-authenticator')
checks += 1
assert.deepEqual(exported.inject, ['slots', 'locale'])
checks += 1
assert.equal(typeof exported.apply, 'function')

const { ctx, calls } = createClientContext()
exported.apply(ctx)

// Dictionaries: one namespace, both shipped locales.
checks += 1
assert.deepEqual(calls.locale.map((entry) => `${entry.ns}/${entry.locale}`),
  ['googleAuthenticator/zh', 'googleAuthenticator/en'])
checks += 1
assert.ok(calls.locale[0].keys > 30, 'the zh dictionary is complete')
checks += 1
assert.equal(calls.locale[0].keys, calls.locale[1].keys, 'both locales define the same keys')

// The panel page: a keyed `main` registration, translated through the inject face.
checks += 1
assert.equal(calls.main.length, 1)
checks += 1
assert.equal(calls.main[0].options.name, 'main')
checks += 1
assert.equal(calls.main[0].options.key, 'google-authenticator', 'the key is the panel id')
checks += 1
assert.equal(calls.main[0].options.locale, 'googleAuthenticator')
checks += 1
assert.equal(typeof calls.main[0].component, 'function', 'the page is a component')
checks += 1
const face = calls.main[0].options.inject()
checks += 1
assert.equal(face.t('panel.title'), 'googleAuthenticator:panel.title', 'the page translates through its face')

// The sidebar icon: same id, ordered, labelled through the dictionary.
checks += 1
assert.equal(calls.panellist.length, 1)
checks += 1
assert.equal(calls.panellist[0].options.name, 'sidebar.panellist')
checks += 1
assert.equal(calls.panellist[0].options.id, 'google-authenticator', 'the icon id equals the main panel key')
checks += 1
assert.equal(typeof calls.panellist[0].options.order, 'number')
checks += 1
assert.equal(typeof calls.panellist[0].options.label, 'function', 'the label resolves at call time')
checks += 1
assert.equal(calls.panellist[0].options.label(), 'googleAuthenticator:panel.label')
checks += 1
assert.equal(calls.panellist[0].options.locale, 'googleAuthenticator')

// The icon component returns an element at any size the sidebar offers.
for (const size of [12, 16, 20, undefined]) {
  const element = calls.panellist[0].component({ size, active: false })
  checks += 1
  assert.equal(element.type, 'svg')
  checks += 1
  assert.ok(element.props.width >= 12, 'the glyph scales with the requested size')
}

// Registration order is main-then-icon, so a failed icon rolls the page back.
checks += 1
assert.ok(calls.effects.indexOf('inject:main') !== -1)
checks += 1
assert.ok(calls.effects.indexOf('inject:sidebar.panellist') > calls.effects.indexOf('inject:main'))

// A failing panellist registration must undo the main registration.
{
  const undone = []
  const failing = {
    effect(fn) { return fn() },
    locale: { register: () => () => {}, bind: () => (key) => key },
    slots: {
      inject(name, fn) { return fn() },
      register(options, component) {
        if (options.name === 'main') return () => { undone.push('main') }
        throw new Error('panellist unavailable')
      },
    },
  }
  checks += 1
  assert.throws(() => exported.apply(failing), /panellist unavailable/u)
  checks += 1
  assert.deepEqual(undone, ['main'], 'the page is rolled back when the icon cannot register')
}

// Regression guard: the row headline must be the user's label, never the
// internal digest id. The components are not rendered here, so this pins the
// one expression that decides it.
{
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  checks += 1
  assert.ok(source.includes('account.label || account.id'),
    'the account row shows the label, falling back to the id only when empty')
  checks += 1
  assert.ok(!/h\('span', \{ className: 'dga-name' \}, account\.id\)/.test(source),
    'the row headline is never the bare record id')
}

// The per-row shortcut: one click copies the live code, and a code whose step
// is already spent cannot be copied.
{
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  checks += 1
  assert.ok(source.includes("label: t('action.copyCode')"),
    'each row offers a one-click copy of its code')
  checks += 1
  assert.ok(/h\(CopyButton, \{\s*value: account\.code,/u.test(source),
    'the copied value is the live code, not the grouped display text')
  checks += 1
  assert.ok(source.includes('disabled: remaining <= 0'),
    'an expired step disables the copy button instead of handing over a dead code')
}

process.stdout.write(`client: ${checks} checks passed\n`)
