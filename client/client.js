/**
 * The left-sidebar panel for `dsh-google-authenticator`.
 *
 * A client bundle is a lazy CJS-factory registration, not an ES module: the
 * web shell loads this file and calls the factory when the module is first
 * materialized. Only the shell's static module table is available to
 * `require`, so this file asks for `react` and nothing else — no JSX, no
 * bundler, no build step.
 *
 * The panel registers a keyed `main` entry (the page) and the matching
 * `sidebar.panellist` icon, which is what puts it in the left column. All data
 * comes from the Host's fenced route in `lib/api.js`; codes are computed on the
 * Host so the account secrets never enter the browser.
 */
window.__ModuleLoader__.load({
  id: 'dsh-google-authenticator',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    var React = require('react')
    var h = React.createElement

    /** Panel key, panellist id and locale namespace: one identity. */
    var PANEL_ID = 'google-authenticator'
    var NS = 'googleAuthenticator'
    var STYLE_ID = 'dsh-google-authenticator-style'
    var API_PATH = '/dsh-google-authenticator/api'

    // ----------------------------------------------------------------- locale

    var ZH = {
      'panel.label': '身份验证器',
      'panel.title': '谷歌身份验证器',
      'panel.subtitle': '两步验证动态口令（TOTP），密钥保存在 DSH 凭据记录中。',
      'action.refresh': '刷新',
      'action.add': '添加账号',
      'action.cancel': '取消',
      'action.submit': '保存账号',
      'action.saving': '保存中…',
      'action.reveal': '查看密钥',
      'action.hide': '隐藏',
      'action.remove': '删除',
      'action.confirmRemove': '确认删除',
      'action.copy': '复制',
      'action.copied': '已复制',
      'action.copyCode': '复制验证码',
      'action.copiedCode': '验证码已复制',
      'action.retry': '重试',
      'empty.title': '还没有账号',
      'empty.body': '添加一个 TOTP 账号：粘贴服务给出的密钥，或直接生成一个新密钥把 URI 交给对方。',
      'error.title': '无法读取账号',
      'error.forbidden': '这个页面没有通过 DSH 的连接校验，请刷新页面后重试。',
      'error.add': '没法保存这个账号',
      'form.title': '添加账号',
      'form.name': '账号名称',
      'form.nameHint': '例如 github、公司邮箱',
      'form.secret': '密钥或 otpauth:// 链接',
      'form.secretHint': '粘贴 base32 密钥（空格可有可无），或完整的 otpauth://totp/… 链接',
      'form.issuer': '服务方',
      'form.issuerHint': '选填，例如 GitHub',
      'form.options': '高级选项',
      'form.digits': '位数',
      'form.period': '周期（秒）',
      'form.algorithm': '算法',
      'form.generate': '不填密钥，直接生成一个新密钥',
      'form.overwrite': '覆盖同名账号',
      'provision.title': '账号已保存 — 密钥只显示这一次',
      'provision.body': '把下面的链接或密钥交给需要它的服务或设备，然后关闭这张卡片。它不会再显示，但随时可以在面板里重新查看。',
      'provision.uri': 'otpauth:// 链接',
      'provision.secret': 'Base32 密钥',
      'provision.close': '我已保存，关闭',
      'row.remaining': '{seconds} 秒后刷新',
      'row.expired': '正在刷新…',
      'meta.count': '{count} 个账号',
      'meta.limited': '上限 {max} 个',
      'secret.warning': '这是账号密钥，等同于密码，不要截图或转发。',
    }

    var EN = {
      'panel.label': 'Authenticator',
      'panel.title': 'Google Authenticator',
      'panel.subtitle': 'Two-factor codes (TOTP), with secrets kept in DSH credential records.',
      'action.refresh': 'Refresh',
      'action.add': 'Add account',
      'action.cancel': 'Cancel',
      'action.submit': 'Save account',
      'action.saving': 'Saving…',
      'action.reveal': 'Show secret',
      'action.hide': 'Hide',
      'action.remove': 'Remove',
      'action.confirmRemove': 'Confirm remove',
      'action.copy': 'Copy',
      'action.copied': 'Copied',
      'action.copyCode': 'Copy code',
      'action.copiedCode': 'Code copied',
      'action.retry': 'Retry',
      'empty.title': 'No accounts yet',
      'empty.body': 'Add a TOTP account: paste the secret a service gave you, or mint a new one and hand the URI over.',
      'error.title': 'Could not read accounts',
      'error.forbidden': 'This page is not admitted by the DSH connection check. Reload the page and try again.',
      'error.add': 'Could not save this account',
      'form.title': 'Add account',
      'form.name': 'Account name',
      'form.nameHint': 'for example github or work-mail',
      'form.secret': 'Secret or otpauth:// URI',
      'form.secretHint': 'Paste the base32 secret (spaces optional) or a full otpauth://totp/… URI',
      'form.issuer': 'Issuer',
      'form.issuerHint': 'optional, for example GitHub',
      'form.options': 'Advanced options',
      'form.digits': 'Digits',
      'form.period': 'Period (s)',
      'form.algorithm': 'Algorithm',
      'form.generate': 'Mint a new secret instead of pasting one',
      'form.overwrite': 'Replace an account with the same name',
      'provision.title': 'Account saved — this secret is shown once',
      'provision.body': 'Hand the URI or the secret to the service or device that needs it, then close this card. It will not be shown again, though the panel can always reveal it.',
      'provision.uri': 'otpauth:// URI',
      'provision.secret': 'Base32 secret',
      'provision.close': 'Saved, close',
      'row.remaining': '{seconds}s until refresh',
      'row.expired': 'Refreshing…',
      'meta.count': '{count} accounts',
      'meta.limited': 'limit {max}',
      'secret.warning': 'This is the account secret; it is as sensitive as a password.',
    }

    // ------------------------------------------------------------------ style

    var CSS = [
      '.dga-root{display:flex;flex-direction:column;height:100%;min-height:0;color:var(--dsw-alias-label-primary,#1f2328);',
      'font-family:var(--ds-font-family,inherit);font-size:13px;background:var(--dsw-specific-main-fill,transparent)}',
      '.dga-head{display:flex;flex-direction:column;gap:4px;padding:18px 20px 12px;',
      'border-bottom:1px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08))}',
      '.dga-head-row{display:flex;align-items:center;gap:8px}',
      '.dga-title{font-size:15px;font-weight:600;margin:0;flex:1}',
      '.dga-subtitle{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280)}',
      '.dga-meta{font-size:11px;color:var(--dsw-alias-label-caption,#8b949e);display:flex;gap:10px}',
      '.dga-body{flex:1;min-height:0;overflow:auto;padding:14px 20px 28px;',
      'scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.2)) transparent}',
      '.dga-btn{font:inherit;font-size:12px;line-height:1;display:inline-flex;align-items:center;gap:6px;',
      'padding:7px 11px;border-radius:var(--dsw-radius-sm,6px);cursor:pointer;white-space:nowrap;',
      'border:1px solid var(--dsw-alias-border-l3,rgba(0,0,0,.14));',
      'background:var(--dsw-alias-button-elevated-fill,#fff);color:inherit;transition:background .15s ease}',
      '.dga-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}',
      '.dga-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,#3b82f6);',
      'outline-offset:2px}',
      '.dga-btn:disabled{opacity:.55;cursor:default}',
      '.dga-btn-primary{background:var(--dsw-alias-state-business-primary,#2563eb);',
      'border-color:transparent;color:#fff}',
      '.dga-btn-primary:hover{filter:brightness(1.06);background:var(--dsw-alias-state-business-primary,#2563eb)}',
      '.dga-btn-danger{color:#d92d20;border-color:rgba(217,45,32,.4)}',
      '.dga-btn-ghost{border-color:transparent;background:transparent}',
      '.dga-list{display:flex;flex-direction:column;gap:10px;list-style:none;margin:0;padding:0}',
      '.dga-card{display:grid;grid-template-columns:1fr auto;gap:4px 14px;align-items:center;',
      'padding:12px 14px;border-radius:var(--dsw-radius-md,10px);',
      'border:1px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));',
      'background:var(--dsw-alias-button-elevated-fill,transparent)}',
      '.dga-ident{min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.dga-name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dga-issuer{font-size:11px;color:var(--dsw-alias-label-secondary,#6b7280)}',
      '.dga-code{font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,monospace);',
      'font-size:23px;letter-spacing:.14em;font-variant-numeric:tabular-nums;text-align:right}',
      '.dga-code-half{color:var(--dsw-alias-label-primary,#1f2328)}',
      '.dga-actions{display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:flex-end;',
      'grid-column:1/-1;margin-top:6px}',
      '.dga-track{grid-column:1/-1;height:3px;border-radius:999px;overflow:hidden;',
      'background:var(--dsw-alias-border-l3,rgba(0,0,0,.08))}',
      '.dga-fill{height:100%;border-radius:999px;background:var(--dsw-alias-state-business-primary,#2563eb);',
      'transition:width .95s linear,background .3s ease}',
      '.dga-fill-urgent{background:#d92d20}',
      '.dga-note{font-size:11px;color:var(--dsw-alias-label-caption,#8b949e);margin-top:6px;grid-column:1/-1}',
      '.dga-empty{margin:32px auto;max-width:420px;text-align:center;display:flex;flex-direction:column;',
      'gap:8px;align-items:center;color:var(--dsw-alias-label-secondary,#6b7280)}',
      '.dga-empty h3{margin:0;font-size:14px;color:var(--dsw-alias-label-primary,#1f2328)}',
      '.dga-empty p{margin:0;font-size:12px;line-height:1.6}',
      '.dga-error{margin:18px 0;padding:12px 14px;border-radius:var(--dsw-radius-md,10px);',
      'border:1px solid rgba(217,45,32,.35);background:rgba(217,45,32,.06);display:flex;flex-direction:column;gap:8px}',
      '.dga-error strong{font-size:12px}',
      '.dga-error span{font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280);word-break:break-word}',
      '.dga-veil{position:fixed;inset:0;background:rgba(15,23,42,.42);display:flex;align-items:center;',
      'justify-content:center;padding:24px;z-index:60}',
      '.dga-dialog{width:min(520px,100%);max-height:calc(100vh - 48px);overflow:auto;display:flex;',
      'flex-direction:column;gap:12px;padding:18px 20px;border-radius:var(--dsw-radius-md,12px);',
      'background:var(--dsw-alias-button-elevated-fill,#fff);color:var(--dsw-alias-label-primary,#1f2328);',
      'box-shadow:0 18px 48px rgba(15,23,42,.28)}',
      '.dga-dialog h3{margin:0;font-size:14px}',
      '.dga-dialog p{margin:0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#6b7280)}',
      '.dga-field{display:flex;flex-direction:column;gap:4px}',
      '.dga-field label{font-size:12px;font-weight:600}',
      '.dga-field small{font-size:11px;color:var(--dsw-alias-label-caption,#8b949e)}',
      '.dga-input,.dga-select{font:inherit;font-size:12px;padding:7px 9px;border-radius:var(--dsw-radius-sm,6px);',
      'border:1px solid var(--dsw-alias-border-l3,rgba(0,0,0,.16));',
      'background:var(--dsw-alias-fill-l2,#fff);color:inherit;width:100%;box-sizing:border-box}',
      '.dga-input:focus-visible,.dga-select:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid ',
      'var(--dsw-focus-ring-color,#3b82f6);outline-offset:1px}',
      '.dga-textarea{min-height:62px;resize:vertical;font-family:var(--ds-font-family-code,monospace);',
      'letter-spacing:.04em}',
      '.dga-inline{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}',
      '.dga-check{display:flex;gap:8px;align-items:flex-start;font-size:12px}',
      '.dga-check input{margin-top:2px}',
      '.dga-dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:2px}',
      '.dga-material{display:flex;flex-direction:column;gap:6px;padding:10px;border-radius:var(--dsw-radius-sm,6px);',
      'background:var(--dsw-alias-fill-l2,rgba(0,0,0,.04))}',
      '.dga-material-head{display:flex;align-items:center;gap:8px;font-size:11px;font-weight:600;',
      'color:var(--dsw-alias-label-secondary,#6b7280)}',
      '.dga-material code{font-family:var(--ds-font-family-code,monospace);font-size:11px;',
      'word-break:break-all;line-height:1.5;user-select:all}',
      '.dga-warn{font-size:11px;color:#b54708}',
    ].join('')

    /** Insert the panel's stylesheet exactly once per document. */
    function ensureStyle() {
      if (typeof document === 'undefined') return
      if (document.getElementById(STYLE_ID) !== null) return
      var element = document.createElement('style')
      element.id = STYLE_ID
      element.textContent = CSS
      document.head.appendChild(element)
    }

    // ------------------------------------------------------------------- http

    /**
     * Resolve one API route against the page's own directory, so a GUI served
     * under a reverse-proxy prefix keeps that prefix. A leading slash would pin
     * the request to the origin root and miss the route.
     */
    function apiUrl(method) {
      var base = typeof document === 'undefined' ? 'http://dsh.internal/' : document.baseURI
      var url = new URL(base)
      url.search = ''
      url.hash = ''
      if (!url.pathname.endsWith('/')) url.pathname += '/'
      var relative = (API_PATH + '/' + method).replace(/^\/+/, '')
      return new URL(relative, url.href).href
    }

    /** POST one method and unwrap the `{ ok, value }` envelope. */
    async function callApi(method, payload) {
      var response
      try {
        response = await fetch(apiUrl(method), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload === undefined ? {} : payload),
          credentials: 'same-origin',
        })
      } catch (error) {
        throw new Error('network error: ' + (error instanceof Error ? error.message : String(error)))
      }
      var body
      try {
        body = await response.json()
      } catch {
        throw new Error('the host answered ' + response.status + ' without JSON')
      }
      if (body === null || typeof body !== 'object' || body.ok !== true) {
        var message = body && body.error && body.error.message ? body.error.message : 'request failed'
        var failure = new Error(message)
        failure.status = response.status
        throw failure
      }
      return body.value
    }

    // -------------------------------------------------------------- utilities

    /** Split a code into the halves the mobile app shows. */
    function groupCode(code) {
      var text = String(code === undefined || code === null ? '' : code)
      var half = Math.ceil(text.length / 2)
      return [text.slice(0, half), text.slice(half)]
    }

    /** Copy text, reporting whether it worked. */
    async function copyText(value) {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(value)
          return true
        }
      } catch { /* fall through to the legacy path */ }
      try {
        var area = document.createElement('textarea')
        area.value = value
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        var copied = document.execCommand('copy')
        document.body.removeChild(area)
        return copied
      } catch {
        return false
      }
    }

    /** A copy button that reports success for a moment. */
    function CopyButton(props) {
      var state = React.useState(false)
      var copied = state[0]
      var setCopied = state[1]
      React.useEffect(function () {
        if (!copied) return undefined
        var timer = setTimeout(function () { setCopied(false) }, 1600)
        return function () { clearTimeout(timer) }
      }, [copied])
      return h('button', {
        type: 'button',
        className: props.className || 'dga-btn dga-btn-ghost',
        disabled: props.disabled === true,
        onClick: async function () {
          if (props.disabled === true) return
          if (await copyText(props.value)) setCopied(true)
        },
      }, copied ? props.copiedLabel : props.label)
    }

    // ------------------------------------------------------------------- icon

    /** The sidebar glyph: a keyhole badge, drawn inline so no icon package is needed. */
    function AuthenticatorIcon(props) {
      var size = typeof props.size === 'number' && props.size > 0 ? props.size : 16
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      h('path', { d: 'M12 3 5 6v6c0 4.2 2.9 7.4 7 9 4.1-1.6 7-4.8 7-9V6l-7-3Z' }),
      h('circle', { cx: 12, cy: 11, r: 2.1 }),
      h('path', { d: 'M12 13.1v3.2' }))
    }

    // ------------------------------------------------------------------- form

    var EMPTY_FORM = {
      name: '',
      secret: '',
      issuer: '',
      digits: '6',
      period: '30',
      algorithm: 'SHA1',
      generate: false,
      overwrite: false,
    }

    /** The add-account dialog. */
    function AddDialog(props) {
      var t = props.t
      var state = React.useState(EMPTY_FORM)
      var form = state[0]
      var setForm = state[1]
      var busyState = React.useState(false)
      var busy = busyState[0]
      var setBusy = busyState[1]
      var errorState = React.useState('')
      var error = errorState[0]
      var setError = errorState[1]
      var optionsState = React.useState(false)
      var showOptions = optionsState[0]
      var setShowOptions = optionsState[1]

      /** Patch one field. */
      function update(key, value) {
        setForm(function (previous) {
          var next = Object.assign({}, previous)
          next[key] = value
          return next
        })
      }

      async function submit(event) {
        if (event) event.preventDefault()
        if (busy) return
        setBusy(true)
        setError('')
        try {
          var payload = {
            account: form.name,
            issuer: form.issuer === '' ? undefined : form.issuer,
            digits: Number(form.digits),
            period: Number(form.period),
            algorithm: form.algorithm,
            overwrite: form.overwrite === true,
          }
          if (form.generate) payload.generate = true
          else payload.secret = form.secret
          props.onSaved(await callApi('add', payload))
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        } finally {
          setBusy(false)
        }
      }

      return h('div', {
        className: 'dga-veil',
        role: 'presentation',
        onMouseDown: function (event) { if (event.target === event.currentTarget) props.onClose() },
      },
      h('form', { className: 'dga-dialog', onSubmit: submit, role: 'dialog', 'aria-modal': 'true' },
        h('h3', null, t('form.title')),
        h('div', { className: 'dga-field' },
          h('label', { htmlFor: 'dga-name' }, t('form.name')),
          h('input', {
            id: 'dga-name',
            className: 'dga-input',
            value: form.name,
            autoFocus: true,
            placeholder: t('form.nameHint'),
            onChange: function (event) { update('name', event.target.value) },
          })),
        form.generate ? null : h('div', { className: 'dga-field' },
          h('label', { htmlFor: 'dga-secret' }, t('form.secret')),
          h('textarea', {
            id: 'dga-secret',
            className: 'dga-input dga-textarea',
            value: form.secret,
            spellCheck: false,
            placeholder: 'JBSWY3DPEHPK3PXP',
            onChange: function (event) { update('secret', event.target.value) },
          }),
          h('small', null, t('form.secretHint'))),
        h('div', { className: 'dga-field' },
          h('label', { htmlFor: 'dga-issuer' }, t('form.issuer')),
          h('input', {
            id: 'dga-issuer',
            className: 'dga-input',
            value: form.issuer,
            placeholder: t('form.issuerHint'),
            onChange: function (event) { update('issuer', event.target.value) },
          })),
        h('label', { className: 'dga-check' },
          h('input', {
            type: 'checkbox',
            checked: form.generate,
            onChange: function (event) { update('generate', event.target.checked) },
          }),
          h('span', null, t('form.generate'))),
        showOptions
          ? h('div', { className: 'dga-inline' },
            h('div', { className: 'dga-field' },
              h('label', { htmlFor: 'dga-digits' }, t('form.digits')),
              h('select', {
                id: 'dga-digits',
                className: 'dga-select',
                value: form.digits,
                onChange: function (event) { update('digits', event.target.value) },
              }, h('option', { value: '6' }, '6'), h('option', { value: '8' }, '8'))),
            h('div', { className: 'dga-field' },
              h('label', { htmlFor: 'dga-period' }, t('form.period')),
              h('select', {
                id: 'dga-period',
                className: 'dga-select',
                value: form.period,
                onChange: function (event) { update('period', event.target.value) },
              }, h('option', { value: '30' }, '30'), h('option', { value: '60' }, '60'))),
            h('div', { className: 'dga-field' },
              h('label', { htmlFor: 'dga-algorithm' }, t('form.algorithm')),
              h('select', {
                id: 'dga-algorithm',
                className: 'dga-select',
                value: form.algorithm,
                onChange: function (event) { update('algorithm', event.target.value) },
              }, h('option', { value: 'SHA1' }, 'SHA1'),
              h('option', { value: 'SHA256' }, 'SHA256'),
              h('option', { value: 'SHA512' }, 'SHA512'))))
          : h('button', {
            type: 'button',
            className: 'dga-btn dga-btn-ghost',
            onClick: function () { setShowOptions(true) },
          }, t('form.options')),
        h('label', { className: 'dga-check' },
          h('input', {
            type: 'checkbox',
            checked: form.overwrite,
            onChange: function (event) { update('overwrite', event.target.checked) },
          }),
          h('span', null, t('form.overwrite'))),
        error === '' ? null : h('div', { className: 'dga-material' },
          h('div', { className: 'dga-material-head' }, t('error.add')),
          h('code', null, error)),
        h('div', { className: 'dga-dialog-actions' },
          h('button', {
            type: 'button',
            className: 'dga-btn',
            onClick: props.onClose,
            disabled: busy,
          }, t('action.cancel')),
          h('button', {
            type: 'submit',
            className: 'dga-btn dga-btn-primary',
            disabled: busy,
          }, busy ? t('action.saving') : t('action.submit')))))
    }

    /** The one-time provisioning card shown after a secret is minted. */
    function ProvisionCard(props) {
      var t = props.t
      var result = props.result
      return h('div', {
        className: 'dga-veil',
        role: 'presentation',
        onMouseDown: function (event) { if (event.target === event.currentTarget) props.onClose() },
      },
      h('div', { className: 'dga-dialog', role: 'dialog', 'aria-modal': 'true' },
        h('h3', null, t('provision.title')),
        h('p', null, t('provision.body')),
        h('div', { className: 'dga-material' },
          h('div', { className: 'dga-material-head' }, t('provision.uri'),
            h(CopyButton, { value: result.uri, label: t('action.copy'), copiedLabel: t('action.copied') })),
          h('code', null, result.uri)),
        h('div', { className: 'dga-material' },
          h('div', { className: 'dga-material-head' }, t('provision.secret'),
            h(CopyButton, { value: result.secret, label: t('action.copy'), copiedLabel: t('action.copied') })),
          h('code', null, result.secret)),
        h('div', { className: 'dga-warn' }, t('secret.warning')),
        h('div', { className: 'dga-dialog-actions' },
          h('button', {
            type: 'button',
            className: 'dga-btn dga-btn-primary',
            onClick: props.onClose,
          }, t('provision.close')))))
    }

    // ------------------------------------------------------------------ panel

    /** One account row: identity, live code, countdown and actions. */
    function AccountRow(props) {
      var t = props.t
      var account = props.account
      var remaining = Math.max(0, Math.min(account.period, account.remaining))
      var fraction = account.period > 0 ? remaining / account.period : 0
      var urgent = remaining <= 5
      var confirmState = React.useState(false)
      var confirming = confirmState[0]
      var setConfirming = confirmState[1]
      var revealState = React.useState(null)
      var material = revealState[0]
      var setMaterial = revealState[1]
      var busyState = React.useState(false)
      var busy = busyState[0]
      var setBusy = busyState[1]
      var halves = groupCode(account.code)

      React.useEffect(function () {
        if (!confirming) return undefined
        var timer = setTimeout(function () { setConfirming(false) }, 4000)
        return function () { clearTimeout(timer) }
      }, [confirming])

      async function toggleReveal() {
        if (material !== null) {
          setMaterial(null)
          return
        }
        setBusy(true)
        try {
          setMaterial(await callApi('reveal', { account: account.id }))
        } catch (failure) {
          props.onError(failure instanceof Error ? failure.message : String(failure))
        } finally {
          setBusy(false)
        }
      }

      async function remove() {
        if (!confirming) {
          setConfirming(true)
          return
        }
        setBusy(true)
        try {
          await callApi('remove', { account: account.id })
          props.onRemoved(account.id)
        } catch (failure) {
          props.onError(failure instanceof Error ? failure.message : String(failure))
        } finally {
          setBusy(false)
        }
      }

      return h('li', { className: 'dga-card' },
        h('div', { className: 'dga-ident' },
          // The label is what the user typed; the record id is an internal
          // ASCII digest and must never be the headline.
          h('span', { className: 'dga-name', title: account.id }, account.label || account.id),
          account.issuer === undefined
            ? null
            : h('span', { className: 'dga-issuer' }, account.issuer)),
        h('div', { className: 'dga-code' },
          h('span', { className: 'dga-code-half' }, halves[0]),
          ' ',
          h('span', { className: 'dga-code-half' }, halves[1])),
        h('div', { className: 'dga-track' },
          h('div', {
            className: 'dga-fill' + (urgent ? ' dga-fill-urgent' : ''),
            style: { width: Math.round(fraction * 100) + '%' },
          })),
        h('div', { className: 'dga-actions' },
          h('span', {
            className: 'dga-issuer',
            style: { marginRight: 'auto' },
          }, remaining > 0 ? t('row.remaining', { seconds: remaining }) : t('row.expired')),
          h(CopyButton, {
            value: account.code,
            label: t('action.copyCode'),
            copiedLabel: t('action.copiedCode'),
            className: 'dga-btn dga-btn-primary',
            // A code inside its last second is about to be replaced; copying it
            // would hand out a value that is already dead.
            disabled: remaining <= 0,
          }),
          h('button', {
            type: 'button',
            className: 'dga-btn',
            onClick: toggleReveal,
            disabled: busy,
          }, material === null ? t('action.reveal') : t('action.hide')),
          h('button', {
            type: 'button',
            className: 'dga-btn dga-btn-danger',
            onClick: remove,
            disabled: busy,
          }, confirming ? t('action.confirmRemove') : t('action.remove'))),
        material === null ? null : h('div', { className: 'dga-note' },
          h('div', { className: 'dga-material' },
            h('div', { className: 'dga-material-head' }, t('provision.uri'),
              h(CopyButton, { value: material.uri, label: t('action.copy'), copiedLabel: t('action.copied') })),
            h('code', null, material.uri)),
          h('div', { className: 'dga-material' },
            h('div', { className: 'dga-material-head' }, t('provision.secret'),
              h(CopyButton, { value: material.secret, label: t('action.copy'), copiedLabel: t('action.copied') })),
            h('code', null, material.secret)),
          h('div', { className: 'dga-warn' }, t('secret.warning'))))
    }

    /** The whole panel. */
    function AuthenticatorPanel(props) {
      var t = props.t
      var statusState = React.useState('loading')
      var status = statusState[0]
      var setStatus = statusState[1]
      var accountsState = React.useState([])
      var accounts = accountsState[0]
      var setAccounts = accountsState[1]
      var settingsState = React.useState(null)
      var settings = settingsState[0]
      var setSettings = settingsState[1]
      var errorState = React.useState('')
      var error = errorState[0]
      var setError = errorState[1]
      var dialogState = React.useState(false)
      var adding = dialogState[0]
      var setAdding = dialogState[1]
      var provisionState = React.useState(null)
      var provision = provisionState[0]
      var setProvision = provisionState[1]
      var clockState = React.useState(Date.now())
      var clock = clockState[0]
      var setClock = clockState[1]

      /** Local countdown base: the host's remaining value, aged locally. */
      var baseState = React.useState({ at: Date.now(), rows: [] })
      var base = baseState[0]
      var setBase = baseState[1]

      var refresh = React.useCallback(async function () {
        try {
          var value = await callApi('list', {})
          setAccounts(value.accounts ?? [])
          setSettings(value.settings ?? null)
          setBase({ at: Date.now(), rows: value.accounts ?? [] })
          setStatus('ready')
          setError('')
        } catch (failure) {
          setStatus('error')
          setError(failure instanceof Error ? failure.message : String(failure))
        }
      }, [])

      React.useEffect(function () {
        ensureStyle()
        refresh()
      }, [refresh])

      // One clock tick per second drives the countdown, and crossing a step
      // boundary triggers a refresh so a new code appears without a poll.
      React.useEffect(function () {
        var timer = setInterval(function () { setClock(Date.now()) }, 1000)
        return function () { clearInterval(timer) }
      }, [])

      var view = React.useMemo(function () {
        var elapsed = Math.floor((clock - base.at) / 1000)
        return base.rows.map(function (row) {
          return Object.assign({}, row, {
            remaining: Math.max(0, row.remaining - elapsed),
          })
        })
      }, [base, clock])

      var expired = view.some(function (row) { return row.remaining <= 0 })

      React.useEffect(function () {
        if (!expired) return undefined
        var timer = setTimeout(function () { refresh() }, 400)
        return function () { clearTimeout(timer) }
      }, [expired, refresh])

      var isForbidden = error !== '' && /forbidden|unauthorized/iu.test(error)

      return h('div', { className: 'dga-root' },
        h('div', { className: 'dga-head' },
          h('div', { className: 'dga-head-row' },
            h('h2', { className: 'dga-title' }, t('panel.title')),
            h('button', {
              type: 'button',
              className: 'dga-btn dga-btn-ghost',
              onClick: function () { refresh() },
              title: t('action.refresh'),
            }, t('action.refresh')),
            h('button', {
              type: 'button',
              className: 'dga-btn dga-btn-primary',
              onClick: function () { setAdding(true) },
            }, t('action.add'))),
          h('p', { className: 'dga-subtitle' }, t('panel.subtitle')),
          h('div', { className: 'dga-meta' },
            h('span', null, t('meta.count', { count: accounts.length })),
            settings === null
              ? null
              : h('span', null, t('meta.limited', { max: settings.maxAccounts })))),
        h('div', { className: 'dga-body' },
          error === ''
            ? null
            : h('div', { className: 'dga-error' },
              h('strong', null, t('error.title')),
              h('span', null, isForbidden ? t('error.forbidden') : error),
              h('div', null,
                h('button', {
                  type: 'button',
                  className: 'dga-btn',
                  onClick: function () { setStatus('loading'); refresh() },
                }, t('action.retry')))),
          status === 'loading' && accounts.length === 0
            ? h('div', { className: 'dga-empty' }, h('p', null, '…'))
            : view.length === 0 && error === ''
              ? h('div', { className: 'dga-empty' },
                h('h3', null, t('empty.title')),
                h('p', null, t('empty.body')),
                h('button', {
                  type: 'button',
                  className: 'dga-btn dga-btn-primary',
                  onClick: function () { setAdding(true) },
                }, t('action.add')))
              : h('ul', { className: 'dga-list' }, view.map(function (account) {
                return h(AccountRow, {
                  key: account.id,
                  t: t,
                  account: account,
                  onError: function (message) { setError(message) },
                  onRemoved: function (id) {
                    setAccounts(function (previous) {
                      return previous.filter(function (row) { return row.id !== id })
                    })
                    setBase(function (previous) {
                      return {
                        at: previous.at,
                        rows: previous.rows.filter(function (row) { return row.id !== id }),
                      }
                    })
                  },
                })
              }))),
        adding
          ? h(AddDialog, {
            t: t,
            onClose: function () { setAdding(false) },
            onSaved: function (result) {
              setAdding(false)
              if (result.generated) setProvision(result)
              refresh()
            },
          })
          : null,
        provision === null
          ? null
          : h(ProvisionCard, {
            t: t,
            result: provision,
            onClose: function () { setProvision(null) },
          }))
    }

    // ------------------------------------------------------------------- apply

    /**
     * Register the panel and its sidebar icon.
     * @param ctx - the client context.
     */
    function apply(ctx) {
      // `bind` is stable and resolves at call time, so the dictionaries may be
      // registered after it; a missing key falls back to the key itself.
      var t = ctx.locale.bind(NS)
      ctx.effect(function () {
        var offZh = ctx.locale.register(NS, 'zh', ZH)
        var offEn = ctx.locale.register(NS, 'en', EN)
        return function () {
          offZh()
          offEn()
        }
      }, 'dsh-google-authenticator: dictionaries')

      ctx.effect(function () {
        // Both slots must exist before registering: the sidebar owns the
        // panellist, the layout owns `main`. Registering the icon second means a
        // failed icon never leaves a panel with no way to reach it.
        return ctx.slots.inject('main', function () {
          return ctx.slots.inject('sidebar.panellist', function () {
            var stopMain = ctx.slots.register({
              name: 'main',
              key: PANEL_ID,
              locale: NS,
              inject: function () {
                return { t: function (key, params) { return t(key, params) } }
              },
            }, AuthenticatorPanel)
            var stopIcon
            try {
              stopIcon = ctx.slots.register({
                name: 'sidebar.panellist',
                id: PANEL_ID,
                order: 40,
                label: function () { return t('panel.label') },
                locale: NS,
              }, AuthenticatorIcon)
            } catch (failure) {
              stopIcon = undefined
              stopMain()
              throw failure
            }
            return function () {
              if (typeof stopIcon === 'function') stopIcon()
              stopMain()
            }
          })
        })
      }, 'dsh-google-authenticator: panel')
    }

    exports.name = 'google-authenticator'
    exports.inject = ['slots', 'locale']
    exports.apply = apply
    return module.exports
  },
})
