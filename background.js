const REAPPLY_DELAY_MS = 400;
const SKIP_URL_RE = /^(chrome|edge|about|chrome-extension|devtools|view-source):/i;

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.error('[ChromeClaw] setPanelBehavior:', err));
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;
  if (!tab?.url || SKIP_URL_RE.test(tab.url)) return;
  setTimeout(() => reapplyCommands(tabId, tab.url), REAPPLY_DELAY_MS);
});

async function reapplyCommands(tabId, url) {
  let host;
  try { host = new URL(url).hostname; } catch { return; }
  if (!host) return;

  if (!chrome.userScripts || typeof chrome.userScripts.execute !== 'function') {
    console.warn('[ChromeClaw] userScripts API not available; auto re-apply skipped');
    return;
  }

  let commands = [];
  try {
    const stored = await chrome.storage.local.get('commands');
    commands = Array.isArray(stored.commands) ? stored.commands : [];
  } catch (e) {
    console.error('[ChromeClaw] storage read failed:', e);
    return;
  }

  const matches = commands
    .filter((c) => c.scope === 'global' || (c.scope === 'site' && c.site === host))
    .sort((a, b) => a.createdAt - b.createdAt);

  for (const cmd of matches) {
    try {
      await chrome.userScripts.execute({
        target: { tabId },
        js: [{ code: cmd.code }],
        world: cmd.world === 'MAIN' ? 'MAIN' : 'USER_SCRIPT'
      });
    } catch (e) {
      console.error('[ChromeClaw] reapply failed for', cmd.id, cmd.prompt, e);
    }
  }
}
