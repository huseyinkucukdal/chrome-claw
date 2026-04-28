# Chrome Claw

Chrome Claw is a Chrome side-panel extension that turns your natural language instructions into JavaScript and runs them directly on the active page. Describe what you want, and Chrome Claw writes and executes the code for you — no coding required.

---

## Features

- **Natural language → JavaScript** — Describe a change ("make the background blue", "add a sticky header") and Chrome Claw generates and runs the matching code via OpenAI.
- **Page-aware mode** — Optionally sends the visible page text to the model so it can translate content, summarize articles, extract data, and more.
- **Save for a site** — Persist a command so it automatically re-runs every time you visit that specific domain.
- **Save globally** — Persist a command that re-runs on every page you open.
- **Conversation history** — Follow-up prompts build on the previous context, letting you refine your commands iteratively.
- **Saved command library** — Browse, filter (All / Global / This site), re-run, or delete saved commands at any time.
- **Model selector** — Ships with a few OpenAI models (`gpt-4o`, `gpt-4o-mini`, `gpt-4.1`, `gpt-5`) preconfigured. You're free to add your own — wire up additional OpenAI models or swap in another provider's API by editing `sidepanel.html` (the `<select id="model">` options) and the `callOpenAI` function in `sidepanel.js`.

---

## Screenshots

> _Add screenshots here._

---

## Requirements

| Requirement | Detail |
|---|---|
| Browser | Chrome 135 or later |
| Developer Mode | Must be enabled in `chrome://extensions` |
| OpenAI API Key | Required — bring your own key |

> **Why Developer Mode?** Chrome Claw uses the `chrome.userScripts` API to inject generated code. This API is only available when Developer Mode is turned on.

---

## Installation

1. Clone or download this repository.
   ```bash
   git clone https://github.com/your-username/chrome-claw.git
   ```
2. Open **`chrome://extensions`** in Chrome.
3. Enable **Developer mode** (toggle in the top-right corner).
4. Click **Load unpacked** and select the `chrome-claw` folder.
5. The Chrome Claw icon will appear in your toolbar.

---

## Usage

1. Click the Chrome Claw toolbar icon to open the side panel.
2. Paste your **API key** and click **Save**.
3. Select a **model** from the dropdown.
4. Type a prompt describing what you want to do on the page.
5. Choose how to run it:
   - **Run once** — Executes immediately, nothing is saved.
   - **Save for this site** — Saves and runs; will auto re-run on every visit to this domain.
   - **Save globally** — Saves and runs; will auto re-run on every page you open.
6. The generated code appears in the **Generated Code** panel. You can re-run or copy it at any time.

### Page-aware mode

Enable the **Read page** toggle before submitting a prompt. Chrome Claw will extract the visible text of the current page and include it in the request, enabling prompts like:

- "Translate this page to Spanish"
- "Summarize the article in a floating box"
- "Extract all prices and show them in a table"

### Managing saved commands

The **Saved Commands** section lists all persisted commands. Use the filter chips to view **All**, **Global**, or **This site** commands. Each command can be re-run (↻) or deleted (✕) individually. **Delete All** removes everything at once.

---

## How it works

```
User prompt
    │
    ▼
OpenAI Chat Completions API
    │  (system prompt enforces idempotent, injectable JS)
    ▼
Generated JavaScript
    │
    ├─ Run once  ──────────────────▶ chrome.userScripts.execute()
    │
    └─ Save (site / global) ──────▶ chrome.storage.local
                                         │
                              chrome.tabs.onUpdated
                                         │
                                         ▼
                               Auto re-apply on page load
```

The background service worker listens for `tabs.onUpdated` events and re-injects all matching saved commands every time a page finishes loading.

---

## Permissions

| Permission | Reason |
|---|---|
| `storage` | Persist API key, model choice, and saved commands |
| `scripting` | Read page content for page-aware mode |
| `activeTab` | Access the URL and content of the current tab |
| `sidePanel` | Display the extension UI in Chrome's side panel |
| `userScripts` | Inject AI-generated JavaScript into pages |
| `<all_urls>` | Required for `userScripts` to work on any site |

---

## Privacy

- Your API key is stored **locally** in `chrome.storage.local` and never leaves your browser except for direct calls to `api.openai.com`.
- Page content (when **Read page** is enabled) is sent to LLM API

---

## License

[MIT](LICENSE)