/**
 * Dev-only: give the app its real name in the macOS menu bar.
 *
 * In development the app runs from node_modules' `Electron.app`, so the bold
 * application-menu title comes from that bundle's Info.plist (`CFBundleName`) —
 * `app.setName()` cannot override it. This patches the bundle in place so the
 * menu reads "Network Inspector" during `npm run dev`. Packaged builds get the
 * correct name from electron-builder's `productName`, so this is dev-only.
 *
 * Safe no-op on non-macOS and if the bundle/tools are missing.
 */

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const APP_NAME = 'Network Inspector'
const __dirname = dirname(fileURLToPath(import.meta.url))
const root = join(__dirname, '..')

if (process.platform !== 'darwin') {
  process.exit(0)
}

const plist = join(root, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'Info.plist')

if (!existsSync(plist)) {
  // Electron not installed yet (e.g. postinstall ordering) — nothing to do.
  process.exit(0)
}

for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
  try {
    execFileSync('/usr/bin/plutil', ['-replace', key, '-string', APP_NAME, plist])
  } catch {
    // plutil missing or key not present — leave the bundle untouched.
  }
}

console.log(`[set-dev-name] Electron.app menu name → "${APP_NAME}"`)
