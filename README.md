# DiffLoop — Local-First AI Correction-to-Eval Workbench

**Turn Everyday AI Edits Into Your Own Private Eval Suite.**

DiffLoop is a zero-instrumentation Chrome Extension (Manifest V3) and local-first QA Workbench built for 5–20 person boutique customer support and operations teams. Whenever a frontline agent fixes an AI-generated draft in Zendesk, Intercom, Gmail, ChatGPT, or Claude and hits send, DiffLoop passively captures the diff, scrubs PII strictly on-device, lets QA leads classify recurring mistakes in 1 click, compiles versioned eval datasets + paste-ready SOP prompt rules, and runs before-vs-after regression scorecards.

---

## Privacy & Architecture Guarantees
- **$0 Forever Infrastructure:** Zero backend servers, zero auth providers, zero remote CDNs, zero API keys owned by DiffLoop.
- **100% Client-Side Storage:** All captured diffs, datasets, and eval runs live in your browser's `IndexedDB` (`diffloop_db`) and `chrome.storage.local`.
- **On-Device PII Redaction Shield:** Emails, phone numbers, US SSNs, Luhn-validated credit cards, order/ticket IDs, and custom org blocklist terms are scrubbed locally into deterministic placeholders (`[EMAIL_1]`, `[PHONE_1]`, `[ORDER_1]`) before anything is written to storage.
- **Zero-Nag UX:** Frontline employees are never blocked from sending a message or forced to enter a reason at send time.

---

## 3-Step Chrome Extension Install (Unpacked)
1. **Build the extension bundle:**
   ```bash
   npm install
   npm run build
   ```
   This compiles the MV3 HTML pages (`dashboard.html`, `sidepanel.html`, `demo.html`, `landing/index.html`) and self-contained IIFE bundles (`content.js`, `background.js`) into `dist/`.
2. **Open Chrome Extensions:**
   Navigate to `chrome://extensions` in Google Chrome and toggle **Developer mode** ON (top right).
3. **Load Unpacked:**
   Click **Load unpacked** and select the `dist/` folder inside this repository. Click the DiffLoop toolbar icon to open the Side Panel, or open the full QA Workbench.

---

## Local Development & Verification
```bash
npm run typecheck   # TypeScript strict check
npm test            # Vitest unit & IndexedDB integration suites
npm run build       # Two-pass Vite build (HTML apps + MV3 IIFE scripts)
npm run preview     # Serve dist/ locally on http://localhost:4173
```

Open `http://localhost:4173/demo.html` to test the interactive Support Desk Simulator end-to-end with `http://localhost:4173/dashboard.html`.

---

## $0 Static Hosting Deploy (Cloudflare Pages / GitHub Pages)
Because DiffLoop is 100% client-side with zero backend dependencies, you can host the interactive demo, landing page, and QA Workbench for **$0/month**:

1. Run `npm run build`.
2. **Cloudflare Pages (Direct Upload or Git):**
   - Build command: `npm run build`
   - Build output directory: `dist`
3. **GitHub Pages:**
   - Publish the `dist/` directory via GitHub Actions (`actions/upload-pages-artifact` -> `actions/deploy-pages`).
4. Entry URLs:
   - `/landing/index.html` — Marketing overview
   - `/demo.html` — Interactive Support Desk Simulator
   - `/dashboard.html` — Full QA Workbench
