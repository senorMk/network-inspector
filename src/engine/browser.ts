/**
 * Launch a real Chrome window (Playwright `channel: 'chrome'`) that the user
 * drives by hand. Falls back to bundled Chromium if the Chrome channel is not
 * available on the machine.
 */

import { chromium, type Browser, type BrowserContext } from 'playwright'
import type { CaptureSettings } from '@shared/types'

export interface LaunchedBrowser {
  browser: Browser
  context: BrowserContext
}

export async function launchBrowser(settings: CaptureSettings): Promise<LaunchedBrowser> {
  const launchOpts = {
    headless: settings.headless,
    args: ['--start-maximized']
  }

  let browser: Browser
  try {
    browser = await chromium.launch({ channel: 'chrome', ...launchOpts })
  } catch {
    // Chrome channel missing → fall back to Playwright's bundled Chromium.
    browser = await chromium.launch(launchOpts)
  }

  const context = await browser.newContext({
    viewport: null,
    userAgent: settings.userAgent,
    locale: settings.locale,
    timezoneId: settings.timezoneId,
    ignoreHTTPSErrors: true
  })

  return { browser, context }
}
