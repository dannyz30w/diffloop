# DiffLoop — Local-First AI Correction-to-Eval Workbench

**Turn Everyday AI Edits Into Your Own Private Eval Suite.**

> ### 🚀 [**Try the 30-Second Live Demo →**](https://dannyz30w.github.io/diffloop/demo.html) &nbsp;|&nbsp; [**Open Live QA Workbench →**](https://dannyz30w.github.io/diffloop/dashboard.html) &nbsp;|&nbsp; [**Landing Overview →**](https://dannyz30w.github.io/diffloop/)
> *100% client-side in your browser — zero signup, zero servers, zero telemetry.*

DiffLoop is a zero-instrumentation Chrome Extension (Manifest V3) and local-first QA Workbench built for 5–20 person boutique customer support and operations teams. Whenever a frontline agent fixes an AI-generated draft in **Gmail**, **Zendesk**, **Intercom**, **ChatGPT**, or **Claude** and hits send, DiffLoop passively detects the AI draft insertion, captures the final edited diff, scrubs structured PII on-device, lets QA leads classify recurring mistakes in 1 click, compiles versioned eval datasets + paste-ready SOP prompt rules, and runs before-vs-after regression scorecards.

![DiffLoop Review Queue — Search/Domain Filters, 1-Click Manual Name Scrub & Side-by-Side Diff](./docs/screenshots/review-queue.png)

![DiffLoop Datasets & Exports — Chat JSONL, DPO Pairs, Promptfoo YAML, Safe CSV & Dataset-Scoped SOP Rules](./docs/screenshots/datasets-exports.png)

![DiffLoop Regression Lab — Rubric Sanity Check, Saved Run History & Pass-Rate Scorecard](./docs/screenshots/regression-lab.png)

---

## Key Capabilities

- **Production Site Adapters (`src/content/siteAdapters.ts`):** Tailored composer, send-button (`Send (⌘Enter)`, `Submit as Solved/Pending`, `Send and close`), and latest-thread-turn context selectors (`.a3s.aiL`, Zendesk omni-log, Intercom parts) for **Gmail**, **Zendesk**, **Intercom**, **ChatGPT**, and **Claude**, with resilient generic fallbacks.
- **On-Device Structured PII Shield + 1-Click Manual Name Scrub:** Deterministically scrubs emails, formatted & contextual 10-digit phone numbers, US SSNs, Luhn-validated credit cards, order/ticket IDs (excluding standards like `ISO-9001`), and custom org blocklist terms before persistence—plus 1-click manual name/address scrubbing (`Scrub "Priya" → [NAME_1]`) right inside the Review Queue.
- **Hybrid Deterministic + Optional LLM-as-a-Judge Grading:** Combine fast deterministic policy guardrails (`mustContain`, `mustNotContain`, `regexMustMatch`, `maxWords`) with an optional `1–5` **LLM-as-a-Judge** grader (via Local Ollama `$0` or BYOK OpenAI / Anthropic / Gemini) to grade tone, factual grounding, and valid paraphrases—complete with live per-case progress, `Cancel` (`AbortController`), `Test Connection` pings, and run-to-run `FAIL → PASS` / `PASS → FAIL` regression diffs.
- **5-Format Exports & Team JSON Merge:** Export **Chat JSONL**, **DPO Preference Pairs JSONL** (`{ prompt, chosen, rejected }`), **Promptfoo CI YAML** (`promptfooconfig.yaml`), **Formula-Safe RFC-4180 CSV**, and **Dataset-Scoped SOP Rules Markdown**, or merge key-stripped teammate capture JSONs non-destructively.
- **Instant Empty-State Onboarding:** Click **Load 5 Sample Captures & Dataset** on a fresh install to explore a realistic multi-domain queue, versioned dataset, and Regression Lab scorecard in 5 seconds.

---

## Privacy & Architecture Guarantees
- **$0 Forever Infrastructure:** Zero backend servers, zero auth providers, zero remote CDNs, zero API keys owned by DiffLoop.
- **100% Extension-Isolated Storage:** All captured diffs, datasets, and eval runs live strictly in the extension's `IndexedDB` (`diffloop_db`) and `chrome.storage.local`—never inside a host website's origin.
- **Key-Safe Team Handoff (`Merge Team Captures JSON`):** Frontline reps can export their local captures as JSON (with BYOK API keys automatically stripped), and a QA lead can non-destructively **Merge** multiple teammates' JSON files without wiping existing triaged cases or local keys.

---

## 3-Step Chrome Extension Install (Unpacked)
1. **Build the extension bundle:**
   ```bash
   npm install
   npm run build
   ```
   This compiles the HTML apps (`index.html`, `dashboard.html`, `sidepanel.html`, `demo.html`), Retina anti-aliased `ΔL` icons, and self-contained IIFE bundles (`content.js`, `background.js`) into `dist/`.
2. **Open Chrome Extensions:**
   Navigate to `chrome://extensions` in Google Chrome and toggle **Developer mode** ON (top right).
3. **Load Unpacked & Activate:**
   Click **Load unpacked** and select the `dist/` folder. Open a support desk or AI chat tab, click the DiffLoop toolbar icon to open the Side Panel, and click **Enable DiffLoop on `<hostname>`** once to grant host access and register the passive capture agent.

---

## Running Local Ollama ($0 Live Model & LLM-Judge Evals)
To run live prompt regressions and LLM-as-a-Judge grading against a local Ollama model without CORS blocks, start Ollama with:
```bash
OLLAMA_ORIGINS="*" ollama serve
```
Use **Settings & Privacy → Test Connection** to verify connectivity in 1 click, then select **Local Ollama Live Model** in **Regression Lab**.

---

## Local Development & Verification
```bash
npm run typecheck   # TypeScript strict check
npm test            # 8 Vitest unit & IndexedDB integration suites (31 tests)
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
