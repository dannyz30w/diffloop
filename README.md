# DiffLoop — Local-First AI Correction-to-Eval Workbench

**Turn Everyday AI Edits Into Your Own Private Eval Suite.**

DiffLoop is a zero-instrumentation Chrome Extension (Manifest V3) and local-first QA Workbench built for 5–20 person boutique customer support and operations teams. Whenever a frontline agent fixes an AI-generated draft in Zendesk, Intercom, Gmail, ChatGPT, or Claude and hits send, DiffLoop passively detects the AI draft insertion, captures the final edited diff, scrubs structured PII on-device, lets QA leads classify recurring mistakes in 1 click, compiles versioned eval datasets + paste-ready SOP prompt rules, and runs before-vs-after regression scorecards.

![DiffLoop Review Queue — On-Device PII Shield & Word-Level Diff](./docs/screenshots/review-queue.png)

![DiffLoop Regression Lab — Rubric Sanity Check, Run History & Pass-Rate Scorecard](./docs/screenshots/regression-lab.png)

---

## Privacy & Architecture Guarantees
- **$0 Forever Infrastructure:** Zero backend servers, zero auth providers, zero remote CDNs, zero API keys owned by DiffLoop.
- **100% Extension-Isolated Storage:** All captured diffs, datasets, and eval runs live strictly in the extension's `IndexedDB` (`diffloop_db`) and `chrome.storage.local`—never inside a host website's origin.
- **On-Device Structured PII Shield:** Deterministically scrubs structured identifiers—**emails, formatted & contextual 10-digit phone numbers, US SSNs, Luhn-validated credit cards, order/ticket IDs (excluding technical standards like `ISO-9001`), and custom org blocklist terms**—into numbered placeholders (`[EMAIL_1]`, `[PHONE_1]`, `[ORDER_1]`) before persistence. *(Note: unstructured free-text personal names or street addresses are not parsed via NER; add sensitive client/staff names to Custom Org Blocklist Terms in Settings.)*
- **Key-Safe Team Handoff (`Merge Team Captures JSON`):** Frontline reps can export their local captures as JSON (with BYOK API keys automatically stripped), and a QA lead can non-destructively **Merge** multiple teammates' JSON files into a single workbench without wiping existing triaged cases or local keys.
- **Zero-Nag Passive UX:** Automatically detects bulk AI copilot insertions and pastes in allowlisted composers—reps edit and hit Send as normal with zero popups or required hotkeys (`Alt+Shift+D` / `Alt+Shift+S` remain available for manual overrides).

---

## 3-Step Chrome Extension Install (Unpacked)
1. **Build the extension bundle:**
   ```bash
   npm install
   npm run build
   ```
   This compiles the HTML apps (`index.html`, `dashboard.html`, `sidepanel.html`, `demo.html`), icons, and self-contained IIFE bundles (`content.js`, `background.js`) into `dist/`.
2. **Open Chrome Extensions:**
   Navigate to `chrome://extensions` in Google Chrome and toggle **Developer mode** ON (top right).
3. **Load Unpacked & Activate:**
   Click **Load unpacked** and select the `dist/` folder. Open a support desk or AI chat tab, click the DiffLoop toolbar icon to open the Side Panel, and click **Enable DiffLoop on `<hostname>`** once to grant host access and register the passive capture agent.

---

## Running Local Ollama ($0 Live Model Evals)
To run live prompt regressions against a local Ollama model from the browser or extension without CORS blocks, start Ollama with:
```bash
OLLAMA_ORIGINS="*" ollama serve
```
Then select **Local Ollama Live Model** in the **Regression Lab** tab.

---

## Local Development & Verification
```bash
npm run typecheck   # TypeScript strict check
npm test            # Vitest unit & IndexedDB integration suites
npm run build       # Two-pass Vite build (HTML apps + MV3 IIFE scripts)
npm run preview     # Serve dist/ locally on http://localhost:4173
```

Entry URLs:
- `http://localhost:4173/` — Landing & architecture overview (`index.html`)
- `http://localhost:4173/demo.html` — Interactive Support Desk Simulator (5 realistic tickets)
- `http://localhost:4173/dashboard.html` — Full 4-Tab QA Workbench

---

## $0 Static Hosting Deploy (Cloudflare Pages / GitHub Pages)
- **Cloudflare Pages:** Build command `npm run build`, output directory `dist`. Root `/` serves `index.html` cleanly.
- **GitHub Pages:** Automated via [.github/workflows/deploy-pages.yml](./.github/workflows/deploy-pages.yml) on every push to `main` (enable **Settings → Pages → Source: GitHub Actions** in your repository).

## License
MIT — see [LICENSE](./LICENSE).
