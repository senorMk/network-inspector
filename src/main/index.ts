/**
 * Electron main process: app lifecycle + window creation. Delegates all feature
 * work to the IPC handlers (ipc.ts) and the on-disk store (store.ts).
 */

import { app, BrowserWindow, Menu, nativeImage } from 'electron'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { registerIpc } from './ipc.js'
import { Store } from './store.js'
import { IPC } from '@shared/types'

const __dirname = dirname(fileURLToPath(import.meta.url))

const APP_NAME = 'Network Inspector'
const APP_DESCRIPTION = "Review any website's network surface — locally."
app.setName(APP_NAME)

function openAbout(): void {
  mainWindow?.webContents.send(IPC.menuAbout)
}

let mainWindow: BrowserWindow | null = null

/** Resolve a bundled resource in both dev (source tree) and packaged builds. */
function resourcePath(rel: string): string {
  const devPath = join(app.getAppPath(), 'resources', rel)
  if (existsSync(devPath)) return devPath
  return join(process.resourcesPath, rel)
}

function appIcon(): Electron.NativeImage | undefined {
  const path = resourcePath('icon.png')
  if (!existsSync(path)) return undefined
  const img = nativeImage.createFromPath(path)
  return img.isEmpty() ? undefined : img
}

function installMenu(): void {
  const isMac = process.platform === 'darwin'
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: APP_NAME,
            submenu: [
              { label: `About ${APP_NAME}`, click: openAbout },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const }
            ]
          }
        ]
      : []),
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }] },
    {
      role: 'help',
      submenu: [{ label: `About ${APP_NAME}`, click: openAbout }]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: APP_NAME,
    icon: appIcon(),
    backgroundColor: '#0d1117',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // Surface renderer/preload failures to the main-process log.
  const wc = mainWindow.webContents
  wc.on('preload-error', (_e, path, error) => console.error('[preload-error]', path, error))
  wc.on('render-process-gone', (_e, details) => console.error('[render-gone]', details))
  wc.on('did-fail-load', (_e, code, desc) => console.error('[did-fail-load]', code, desc))

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  const icon = appIcon()
  // Native panel kept as a fallback; the app menu opens our custom dialog.
  app.setAboutPanelOptions({
    applicationName: APP_NAME,
    applicationVersion: app.getVersion(),
    credits: APP_DESCRIPTION,
    ...(icon ? { iconPath: resourcePath('icon.png') } : {})
  })
  // Dock icon for dev runs (packaged macOS apps use the bundled .icns).
  if (process.platform === 'darwin' && icon) app.dock?.setIcon(icon)
  installMenu()

  const store = new Store(join(app.getPath('userData'), 'network-inspector'))
  await store.init()
  registerIpc(store, () => mainWindow, {
    iconPath: resourcePath('icon.png'),
    description: APP_DESCRIPTION
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
