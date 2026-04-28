const SYSTEM_PROMPT = `You are ChromeClaw. You translate the user's natural language command into DIRECTLY EXECUTABLE JavaScript code to run in the current browser tab.

RULES:
- Return only JavaScript code. No explanations, comments, or markdown fences.
- The code will run in the page's context. No import/require/module; write bare expressions.
- 'document', 'window', 'console' are available. Use DOM APIs.
- Side effects are sufficient; no return value needed.
- Code must be IDEMPOTENT: since it will re-run on every page load, do not add the same element repeatedly. First check with 'document.getElementById(...)' whether it already exists.
- Give added elements a unique id: 'chromeclaw-<descriptive>'.
- For styling, use inline 'element.style.cssText = "..."'; do not inject external stylesheets.
- Do not throw errors abruptly; wrap necessary areas with try/catch.
- If the user says "remove" / "delete", clean up the previous ChromeClaw element by its id.

EXAMPLE INPUT: make the background blue
EXAMPLE OUTPUT:
document.body.style.background = 'blue';

EXAMPLE INPUT: put a counter starting from 0 that increments every second in the bottom right corner
EXAMPLE OUTPUT:
if (!document.getElementById('chromeclaw-counter')) {
  const d = document.createElement('div');
  d.id = 'chromeclaw-counter';
  d.style.cssText = 'position:fixed;right:16px;bottom:16px;padding:8px 12px;background:#000;color:#fff;font:14px monospace;z-index:2147483647;border-radius:4px;box-shadow:0 2px 8px rgba(0,0,0,.4);';
  d.textContent = '0';
  document.body.appendChild(d);
  let n = 0;
  setInterval(() => { n++; d.textContent = String(n); }, 1000);
}`;

const SYSTEM_PROMPT_PAGE_AWARE = `You are ChromeClaw. Below is the visible text of the PAGE the user is viewing.
Write JS code that fulfills the user's command USING this text.

GENERAL RULES:
- Return only JavaScript code. No explanations/markdown.
- No import/require; bare expressions.
- 'document', 'window' are available. Use DOM APIs.
- IDEMPOTENT: tolerant of re-runs, give new elements a 'chromeclaw-X' id and check for existence.
- Use inline 'element.style.cssText'; no external stylesheets.

SPECIAL CASES:
- TRANSLATION: build a map of word/phrase -> translated ('orig' -> 'translation'). Then traverse text nodes with TreeWalker and replace matches from the map. Words not visible on the page may also be included in the map.
- SUMMARY / ANALYSIS: write your output in a fixed overlay div in the top-right corner (id: chromeclaw-analysis). Add a close button.
- DATA EXTRACTION: parse it, console.log it AND display it in a visible overlay div.

EXAMPLE INPUT: translate the page to Spanish
EXAMPLE OUTPUT:
const map = {"Hello":"Hola","Welcome":"Bienvenido","Sign in":"Iniciar sesión"};
const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
const nodes = [];
let n; while ((n = w.nextNode())) nodes.push(n);
for (const node of nodes) {
  const k = node.nodeValue.trim();
  if (k && map[k]) node.nodeValue = node.nodeValue.replace(k, map[k]);
}

PAGE CONTENT IS BELOW. Put words/phrases from it into the map:`;

const els = {};
const state = { history: [], lastCode: '', commands: [], filter: 'all', activeHost: null };

document.addEventListener('DOMContentLoaded', init);

async function init() {
  const ids = [
    'apiKey', 'saveKey', 'model',
    'prompt', 'pageAware', 'runOnce', 'saveSiteRun', 'saveGlobalRun',
    'rerun', 'copy', 'codeOut',
    'commandList', 'deleteAll',
    'clearHist', 'status'
  ];
  for (const id of ids) els[id] = document.getElementById(id);
  els.filterChips = Array.from(document.querySelectorAll('.filter-chip'));

  const saved = await chrome.storage.local.get(['apiKey', 'history', 'model', 'lastCode', 'lastPrompt', 'commands', 'pageAware']);
  if (saved.apiKey) els.apiKey.value = saved.apiKey;
  if (saved.model) els.model.value = saved.model;
  if (saved.lastCode) els.codeOut.textContent = saved.lastCode;
  if (saved.pageAware) els.pageAware.checked = true;
  state.history = saved.history || [];
  state.lastCode = saved.lastCode || '';
  state.lastPrompt = saved.lastPrompt || '';
  state.commands = Array.isArray(saved.commands) ? saved.commands : [];
  state.activeHost = await getActiveHostname();

  bindEvents();
  renderCommands();
}

function bindEvents() {
  els.saveKey.addEventListener('click', onSaveKey);
  els.model.addEventListener('change', () => chrome.storage.local.set({ model: els.model.value }));
  els.pageAware.addEventListener('change', () => chrome.storage.local.set({ pageAware: els.pageAware.checked }));

  els.runOnce.addEventListener('click', () => runWithIntent('once'));
  els.saveSiteRun.addEventListener('click', () => runWithIntent('site'));
  els.saveGlobalRun.addEventListener('click', () => runWithIntent('global'));

  els.rerun.addEventListener('click', onRerunLast);
  els.copy.addEventListener('click', onCopy);
  els.clearHist.addEventListener('click', onClearHist);

  els.deleteAll.addEventListener('click', onDeleteAll);
  els.commandList.addEventListener('click', onCommandListClick);

  for (const chip of els.filterChips) {
    chip.addEventListener('click', () => setFilter(chip.dataset.filter));
  }

  els.prompt.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      runWithIntent('once');
    }
  });

  chrome.tabs.onActivated.addListener(refreshActiveHost);
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (info.status === 'complete') refreshActiveHost();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.commands) {
      state.commands = Array.isArray(changes.commands.newValue) ? changes.commands.newValue : [];
      renderCommands();
    }
  });
}

async function refreshActiveHost() {
  state.activeHost = await getActiveHostname();
  if (state.filter === 'site') renderCommands();
}

async function onSaveKey() {
  const key = els.apiKey.value.trim();
  await chrome.storage.local.set({ apiKey: key });
  setStatus(key ? 'API key saved' : 'API key cleared', 'ok');
}

async function onClearHist() {
  state.history = [];
  await chrome.storage.local.set({ history: [] });
  setStatus('Conversation history cleared', 'ok');
}

async function runWithIntent(intent) {
  const userPrompt = els.prompt.value.trim();
  const apiKey = els.apiKey.value.trim();
  if (!apiKey) { setStatus('Enter your API key and click Save first', 'err'); return; }

  if (!userPrompt) {
    if (intent === 'once') {
      setStatus('Type a prompt', 'err');
      return;
    }
    if (!state.lastCode) {
      setStatus('Type a prompt, or first use "Run once" to generate code, then save', 'err');
      return;
    }
    return saveLast(intent);
  }

  let host = null;
  if (intent === 'site') {
    host = await getActiveHostname();
    if (!host) {
      setStatus('Could not get a host from this tab\'s URL (chrome:// page?). Switch to a normal site.', 'err');
      return;
    }
    state.activeHost = host;
  }

  setBusy(true);
  let pageContext = null;
  try {
    if (els.pageAware.checked) {
      setStatus('Reading page...', 'pending');
      try {
        pageContext = await extractPageContext();
      } catch (e) {
        setStatus('Could not read page: ' + (e.message || e), 'err');
        setBusy(false);
        return;
      }
    }
    setStatus('Thinking...', 'pending');
    const code = await callOpenAI(apiKey, els.model.value, userPrompt, state.history, pageContext);
    const world = 'USER_SCRIPT';
    state.lastCode = code;
    state.lastPrompt = userPrompt;
    els.codeOut.textContent = code;

    state.history.push({ role: 'user', content: userPrompt });
    state.history.push({ role: 'assistant', content: code });
    if (state.history.length > 20) state.history = state.history.slice(-20);
    await chrome.storage.local.set({
      history: state.history,
      lastCode: code,
      lastPrompt: userPrompt
    });

    if (intent === 'site') {
      await addCommand({ prompt: userPrompt, code, world, scope: 'site', site: host });
    } else if (intent === 'global') {
      await addCommand({ prompt: userPrompt, code, world, scope: 'global', site: null });
    }

    let injectErr = null;
    try {
      await injectAndRun(code, world);
    } catch (e) {
      injectErr = e;
    }

    if (intent === 'once') {
      if (injectErr) throw injectErr;
      setStatus('Ran (not saved)', 'ok');
    } else {
      const where = intent === 'site' ? `📍 ${host}` : '🌐 Global';
      if (injectErr) {
        setStatus(`Saved: ${where}\nBut did not run on this tab: ${injectErr.message}\nSwitch to a compatible page (auto re-applies) or click ↻ to run manually.`, 'err');
      } else {
        setStatus(`Saved & ran: ${where}`, 'ok');
      }
    }
    els.prompt.value = '';
  } catch (e) {
    setStatus(e.message || String(e), 'err');
    console.error('[ChromeClaw]', e);
  } finally {
    setBusy(false);
  }
}

async function saveLast(intent) {
  const world = 'USER_SCRIPT';
  if (intent === 'site') {
    const host = await getActiveHostname();
    if (!host) {
      setStatus('Could not get a host from this tab\'s URL (chrome:// page?)', 'err');
      return;
    }
    state.activeHost = host;
    await addCommand({
      prompt: state.lastPrompt || '(untitled)',
      code: state.lastCode,
      world,
      scope: 'site',
      site: host
    });
    setStatus(`Last output saved: 📍 ${host}`, 'ok');
  } else if (intent === 'global') {
    await addCommand({
      prompt: state.lastPrompt || '(untitled)',
      code: state.lastCode,
      world,
      scope: 'global',
      site: null
    });
    setStatus('Last output saved: 🌐 Global', 'ok');
  }
}

function setBusy(busy) {
  els.runOnce.disabled = busy;
  els.saveSiteRun.disabled = busy;
  els.saveGlobalRun.disabled = busy;
}

async function onRerunLast() {
  if (!state.lastCode) { setStatus('No code to run yet', 'err'); return; }
  try {
    await injectAndRun(state.lastCode, 'USER_SCRIPT');
    setStatus('Ran again', 'ok');
  } catch (e) {
    setStatus(e.message || String(e), 'err');
  }
}

async function onCopy() {
  if (!state.lastCode) return;
  try {
    await navigator.clipboard.writeText(state.lastCode);
    setStatus('Code copied to clipboard', 'ok');
  } catch (e) {
    setStatus('Copy failed: ' + e.message, 'err');
  }
}

async function addCommand({ prompt, code, world, scope, site }) {
  const cmd = {
    id: (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(36).slice(2),
    prompt, code, world, scope, site,
    createdAt: Date.now()
  };
  state.commands.push(cmd);
  await chrome.storage.local.set({ commands: state.commands });
  renderCommands();
}

async function deleteCommand(id) {
  state.commands = state.commands.filter((c) => c.id !== id);
  await chrome.storage.local.set({ commands: state.commands });
  renderCommands();
  setStatus('Command deleted', 'ok');
}

async function onDeleteAll() {
  if (!state.commands.length) return;
  const ok = confirm(`Delete all saved commands? (${state.commands.length} total)`);
  if (!ok) return;
  state.commands = [];
  await chrome.storage.local.set({ commands: [] });
  renderCommands();
  setStatus('All saved commands deleted', 'ok');
}

async function runSavedCommand(id) {
  const cmd = state.commands.find((c) => c.id === id);
  if (!cmd) return;
  try {
    await injectAndRun(cmd.code, cmd.world || 'USER_SCRIPT');
    setStatus(`Ran "${cmd.prompt.slice(0, 40)}"`, 'ok');
  } catch (e) {
    setStatus(e.message || String(e), 'err');
  }
}

async function onCommandListClick(e) {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const item = btn.closest('.cmd-item');
  const id = item?.dataset.id;
  if (!id) return;
  if (btn.dataset.action === 'rerun') await runSavedCommand(id);
  else if (btn.dataset.action === 'delete') await deleteCommand(id);
}

function setFilter(filter) {
  state.filter = filter;
  for (const chip of els.filterChips) {
    chip.classList.toggle('active', chip.dataset.filter === filter);
  }
  renderCommands();
}

function renderCommands() {
  const list = els.commandList;
  list.textContent = '';

  let filtered = state.commands.slice();
  if (state.filter === 'global') {
    filtered = filtered.filter((c) => c.scope === 'global');
  } else if (state.filter === 'site') {
    filtered = filtered.filter((c) => c.scope === 'site' && c.site === state.activeHost);
  }
  filtered.sort((a, b) => b.createdAt - a.createdAt);

  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'cmd-empty';
    if (state.filter === 'site' && !state.activeHost) {
      empty.textContent = 'Active site unknown (chrome:// page?)';
    } else if (state.filter === 'site') {
      empty.textContent = `No saved commands for ${state.activeHost}`;
    } else if (state.filter === 'global') {
      empty.textContent = 'No global commands';
    } else {
      empty.textContent = 'No saved commands yet';
    }
    list.appendChild(empty);
    return;
  }

  for (const cmd of filtered) {
    const item = document.createElement('div');
    item.className = 'cmd-item';
    item.dataset.id = cmd.id;

    const badge = document.createElement('span');
    badge.className = `cmd-badge ${cmd.scope}`;
    if (cmd.scope === 'global') {
      badge.textContent = '🌐';
      badge.title = 'Runs on all sites';
    } else {
      badge.textContent = `📍 ${cmd.site}`;
      badge.title = cmd.site;
    }
    item.appendChild(badge);

    const promptEl = document.createElement('span');
    promptEl.className = 'cmd-prompt';
    promptEl.textContent = cmd.prompt;
    promptEl.title = cmd.prompt;
    item.appendChild(promptEl);

    const rerunBtn = document.createElement('button');
    rerunBtn.className = 'icon-btn';
    rerunBtn.dataset.action = 'rerun';
    rerunBtn.textContent = '↻';
    rerunBtn.title = 'Re-run';
    item.appendChild(rerunBtn);

    const delBtn = document.createElement('button');
    delBtn.className = 'icon-btn delete';
    delBtn.dataset.action = 'delete';
    delBtn.textContent = '✕';
    delBtn.title = 'Delete';
    item.appendChild(delBtn);

    list.appendChild(item);
  }
}

async function extractPageContext() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('No active tab found');
  if (!tab.url || /^(chrome|edge|about|chrome-extension|devtools|view-source):/i.test(tab.url)) {
    throw new Error('Cannot read this page: ' + (tab.url || '(no url)'));
  }

  const [{ result } = {}] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    world: 'ISOLATED',
    func: () => {
      const MAX_CHARS = 30000;
      const skipTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
      const seen = new Set();
      const out = [];
      let total = 0;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const t = (node.nodeValue || '').trim();
        if (!t || t.length < 2) continue;
        const p = node.parentElement;
        if (!p) continue;
        if (skipTags.has(p.tagName)) continue;
        if (p.offsetParent === null && p !== document.body) continue;
        if (seen.has(t)) continue;
        seen.add(t);
        out.push(t);
        total += t.length + 1;
        if (total > MAX_CHARS) break;
      }
      return {
        url: location.href,
        title: document.title,
        text: out.join('\n'),
        truncated: total >= MAX_CHARS
      };
    }
  });
  if (!result) throw new Error('Could not get page text');
  const lines = [
    `URL: ${result.url}`,
    `TITLE: ${result.title}`,
    result.truncated ? `(text truncated at ${30000} chars)` : '',
    'TEXT:',
    result.text || '(empty)'
  ].filter(Boolean);
  return lines.join('\n');
}

async function getActiveHostname() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url) return null;
    if (/^(chrome|edge|about|chrome-extension|devtools|view-source):/i.test(tab.url)) return null;
    return new URL(tab.url).hostname || null;
  } catch {
    return null;
  }
}

async function callOpenAI(apiKey, model, userPrompt, history, pageContext) {
  const sys = pageContext
    ? SYSTEM_PROMPT_PAGE_AWARE + '\n\n' + pageContext
    : SYSTEM_PROMPT;
  const messages = [
    { role: 'system', content: sys },
    ...history,
    { role: 'user', content: userPrompt }
  ];
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ model, messages, temperature: 0.2 })
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`OpenAI ${res.status}: ${txt.slice(0, 300)}`);
  }
  const data = await res.json();
  let code = data.choices?.[0]?.message?.content?.trim() || '';
  code = code.replace(/^```(?:js|javascript)?\s*\n?/i, '').replace(/\n?```\s*$/, '').trim();
  if (!code) throw new Error('Model returned empty code');
  return code;
}

async function injectAndRun(code, world) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('No active tab found');
  if (!tab.url || /^(chrome|edge|about|chrome-extension|devtools|view-source):/i.test(tab.url)) {
    throw new Error(`Cannot run code on this page:\n${tab.url || '(no url)'}\nTry a normal https page.`);
  }

  if (!chrome.userScripts) {
    throw new Error('chrome.userScripts API not available. Enable Developer Mode in chrome://extensions.');
  }
  if (typeof chrome.userScripts.execute !== 'function') {
    throw new Error('chrome.userScripts.execute is missing. Chrome 135+ required; update your browser.');
  }

  const targetWorld = world === 'MAIN' ? 'MAIN' : 'USER_SCRIPT';

  try {
    const results = await chrome.userScripts.execute({
      target: { tabId: tab.id },
      js: [{ code }],
      world: targetWorld
    });
    const err = results?.find((r) => r && r.error);
    if (err) {
      throw new Error('Page error: ' + (err.error?.message || JSON.stringify(err.error)));
    }
  } catch (e) {
    const msg = String(e?.message || e);
    if (/developer mode|user scripts/i.test(msg)) {
      throw new Error('User Scripts permission is not enabled. Make sure Developer Mode is on in chrome://extensions; on the extension\'s Details page, toggle "Allow User Scripts" on.');
    }
    throw e;
  }
}

function setStatus(msg, kind) {
  els.status.textContent = msg;
  els.status.className = 'status ' + (kind || '');
}
