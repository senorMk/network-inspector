import type { AppInfo } from '@shared/types'
import { h } from '../dom.js'

export interface AboutDialog {
  el: HTMLElement
  open(): void
}

export function createAboutDialog(loadInfo: () => Promise<AppInfo>): AboutDialog {
  const iconEl = h('img', { class: 'about-icon', alt: 'Network Inspector' }) as HTMLImageElement
  const nameEl = h('div', { class: 'about-name' }, 'Network Inspector')
  const versionEl = h('div', { class: 'about-version' }, '')
  const descEl = h('div', { class: 'about-desc' }, '')
  const versionsEl = h('dl', { class: 'about-versions' })

  const overlay = h(
    'div',
    {
      class: 'modal-overlay hidden',
      onClick: (e: Event) => {
        if (e.target === overlay) close()
      }
    },
    h(
      'div',
      { class: 'modal about-modal' },
      iconEl,
      nameEl,
      versionEl,
      descEl,
      h(
        'div',
        { class: 'about-note' },
        '🔒 Redaction on by default · all capture data stays on this machine'
      ),
      versionsEl,
      h(
        'div',
        { class: 'modal-actions' },
        h('button', { class: 'btn btn-start', onClick: () => close() }, 'Close')
      )
    )
  )

  const close = (): void => overlay.classList.add('hidden')

  const escHandler = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') close()
  }

  let loaded = false
  const open = async (): Promise<void> => {
    overlay.classList.remove('hidden')
    if (!loaded) {
      try {
        const info = await loadInfo()
        if (info.iconDataUrl) iconEl.src = info.iconDataUrl
        nameEl.textContent = info.name
        versionEl.textContent = `Version ${info.version}`
        descEl.textContent = info.description
        versionsEl.replaceChildren(
          ...Object.entries({
            Electron: info.versions.electron,
            Chromium: info.versions.chromium,
            Node: info.versions.node,
            V8: info.versions.v8
          }).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v || '—')])
        )
        loaded = true
      } catch {
        descEl.textContent = 'Could not load app info.'
      }
    }
  }

  document.addEventListener('keydown', escHandler)

  return { el: overlay, open: () => void open() }
}
