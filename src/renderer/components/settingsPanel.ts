import type { CaptureSettings } from '@shared/types'
import { h } from '../dom.js'
import { store } from '../state.js'

export interface SettingsHandlers {
  onSave(settings: CaptureSettings): void
}

export function createSettingsPanel(handlers: SettingsHandlers): {
  el: HTMLElement
  open(): void
} {
  const checkbox = (label: string, hint?: string): { row: HTMLElement; input: HTMLInputElement } => {
    const input = h('input', { type: 'checkbox' }) as HTMLInputElement
    const row = h(
      'label',
      { class: 'set-row check' },
      input,
      h('span', {}, label),
      hint ? h('small', {}, hint) : null
    )
    return { row, input }
  }

  const textField = (
    label: string,
    placeholder: string
  ): { row: HTMLElement; input: HTMLInputElement } => {
    const input = h('input', { type: 'text', placeholder, spellcheck: 'false' }) as HTMLInputElement
    const row = h('label', { class: 'set-row' }, h('span', {}, label), input)
    return { row, input }
  }

  const saveBodies = checkbox('Save response bodies to disk')
  const redact = checkbox('Redact secrets on capture', 'passwords, tokens, cookies, emails')
  const headless = checkbox('Headless (no visible Chrome window)')
  const maxBody = textField('Max body size (MB)', '5')
  const userAgent = textField('User-Agent', 'default')
  const locale = textField('Locale', 'e.g. en-US')
  const timezone = textField('Timezone', 'e.g. America/New_York')
  const hostFilter = textField('Host filter', 'only capture this host')
  const urlFilter = textField('URL filter', 'only capture URLs containing…')

  const warning = h('div', { class: 'redact-warning hidden' },
    '⚠ Redaction is OFF — plaintext passwords, tokens and cookies will be written to disk.')

  redact.input.addEventListener('change', () => {
    warning.classList.toggle('hidden', redact.input.checked)
  })

  const err = h('div', { class: 'set-error hidden' })

  const save = (): void => {
    const mb = parseFloat(maxBody.input.value)
    const settings: CaptureSettings = {
      saveBodies: saveBodies.input.checked,
      redact: redact.input.checked,
      headless: headless.input.checked,
      maxBodyBytes: Number.isFinite(mb) && mb > 0 ? Math.round(mb * 1024 * 1024) : 5 * 1024 * 1024,
      userAgent: userAgent.input.value.trim() || undefined,
      locale: locale.input.value.trim() || undefined,
      timezoneId: timezone.input.value.trim() || undefined,
      hostFilter: hostFilter.input.value.trim() || undefined,
      urlFilter: urlFilter.input.value.trim() || undefined
    }
    if (!settings.redact) {
      const ok = confirm(
        'Redaction is OFF. Plaintext secrets (passwords, tokens, cookies) will be written to disk for this project. Continue?'
      )
      if (!ok) return
    }
    handlers.onSave(settings)
    close()
  }

  const dialog = h(
    'div',
    { class: 'modal' },
    h('div', { class: 'modal-head' }, 'Settings', h('small', {}, 'per current project')),
    saveBodies.row,
    redact.row,
    warning,
    headless.row,
    maxBody.row,
    userAgent.row,
    locale.row,
    timezone.row,
    hostFilter.row,
    urlFilter.row,
    err,
    h(
      'div',
      { class: 'modal-actions' },
      h('button', { class: 'btn btn-ghost', onClick: () => close() }, 'Cancel'),
      h('button', { class: 'btn btn-start', onClick: save }, 'Save')
    )
  )

  const el = h('div', { class: 'modal-overlay hidden', onClick: (e: Event) => {
    if (e.target === el) close()
  } }, dialog)

  const open = (): void => {
    const s = store.state.settings
    saveBodies.input.checked = s.saveBodies
    redact.input.checked = s.redact
    headless.input.checked = s.headless
    maxBody.input.value = String((s.maxBodyBytes / (1024 * 1024)).toFixed(0))
    userAgent.input.value = s.userAgent ?? ''
    locale.input.value = s.locale ?? ''
    timezone.input.value = s.timezoneId ?? ''
    hostFilter.input.value = s.hostFilter ?? ''
    urlFilter.input.value = s.urlFilter ?? ''
    warning.classList.toggle('hidden', s.redact)
    err.classList.add('hidden')
    el.classList.remove('hidden')
  }

  const close = (): void => el.classList.add('hidden')

  return { el, open }
}
