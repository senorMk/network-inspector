import { h } from '../dom.js'
import { store } from '../state.js'

export interface TopBarHandlers {
  onStart(url: string): void
  onStop(): void
  onProjectChange(slug: string): void
  onNewProject(): void
  onOpenSettings(): void
}

export function createTopBar(handlers: TopBarHandlers): { el: HTMLElement } {
  const urlInput = h('input', {
    class: 'url-input',
    type: 'text',
    placeholder: 'https://example.com — the site to inspect',
    spellcheck: 'false'
  }) as HTMLInputElement

  const projectSelect = h('select', {
    class: 'project-select',
    onChange: () => handlers.onProjectChange(projectSelect.value)
  }) as HTMLSelectElement

  const startBtn = h(
    'button',
    { class: 'btn btn-start', onClick: () => handlers.onStart(urlInput.value.trim()) },
    '● Start'
  )
  const stopBtn = h(
    'button',
    { class: 'btn btn-stop', onClick: () => handlers.onStop() },
    '■ Stop'
  )

  const newProjectBtn = h(
    'button',
    { class: 'btn btn-ghost', title: 'New project', onClick: () => handlers.onNewProject() },
    '＋'
  )
  const settingsBtn = h(
    'button',
    { class: 'btn btn-ghost', title: 'Settings', onClick: () => handlers.onOpenSettings() },
    '⚙'
  )

  const el = h(
    'header',
    { class: 'topbar' },
    h('div', { class: 'brand' }, 'Network Inspector'),
    projectSelect,
    newProjectBtn,
    urlInput,
    startBtn,
    stopBtn,
    settingsBtn
  )

  const render = (): void => {
    const s = store.state
    // Projects dropdown
    const want = s.projects.map((p) => p.slug).join(',')
    if (projectSelect.dataset.sig !== want) {
      projectSelect.replaceChildren(
        ...s.projects.map((p) =>
          h('option', { value: p.slug }, `${p.name}${p.baseUrl ? ` — ${p.baseUrl}` : ''}`)
        )
      )
      projectSelect.dataset.sig = want
    }
    projectSelect.value = s.currentProjectSlug

    // Prefill URL from project baseUrl when idle & empty.
    if (s.mode === 'idle' && !urlInput.value && store.currentProject?.baseUrl) {
      urlInput.value = store.currentProject.baseUrl
    }

    const capturing = s.mode === 'capturing'
    startBtn.toggleAttribute('disabled', capturing)
    stopBtn.toggleAttribute('disabled', !capturing)
    urlInput.toggleAttribute('disabled', capturing)
    projectSelect.toggleAttribute('disabled', capturing)
    el.classList.toggle('is-capturing', capturing)
  }

  store.subscribe(render)
  render()
  return { el }
}
