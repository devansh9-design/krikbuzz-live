import { chromium, type Browser } from 'playwright-core';

/** The Edge or Chrome that is already on this computer. */
export async function openBrowser(): Promise<Browser> {
  for (const channel of ['msedge', 'chrome']) {
    const found = await chromium.launch({ channel }).catch(() => null);
    if (found) return found;
  }
  throw new Error('These tests need Microsoft Edge or Google Chrome on this computer.');
}
