# DiffLoop

[![CI & Deploy GitHub Pages](https://github.com/dannyz30w/diffloop/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/dannyz30w/diffloop/actions/workflows/deploy-pages.yml)

DiffLoop is a Chrome Manifest V3 extension and browser-based evaluation workbench built with TypeScript, React, Vite, and IndexedDB. It captures word-level diffs when users edit LLM-generated reply drafts in web composers (Gmail, Zendesk, Intercom, ChatGPT, Claude), redacts structured PII client-side before persistence, and compiles those corrections into regression test suites and exportable datasets.

**Live Links:** [Helpdesk Sandbox](https://dannyz30w.github.io/diffloop/demo.html) · [Evaluation Workbench](https://dannyz30w.github.io/diffloop/dashboard.html) · [Overview](https://dannyz30w.github.io/diffloop/)

---

## Motivation

When people use AI copilots to draft emails or support replies, they routinely fix outdated policy details, hallucinated facts, or stiff phrasing directly in the reply box and click send. The delta between the raw model output and the final sent text is immediately lost unless the application owns the backend SDK.

Capturing and evaluating those edits purely from a browser extension introduces a few interesting systems constraints:

1. Detecting bulk AI draft insertions across heterogeneous DOM editors (`contenteditable`, ProseMirror, CKEditor, `<textarea>`) without flagging normal human typing or interfering with form submission.
2. Persisting captured records across Chrome's isolated content-script boundary without writing sensitive text into the host website's `window.indexedDB` origin or losing writes when the MV3 background service worker suspends.
3. Scrubbing structured identifiers deterministically and idempotently in JavaScript without corrupting non-PII numeric sequences.

## How to Use

### Try It in 30 Seconds (No Install)
1. Open the [**Helpdesk Sandbox**](https://dannyz30w.github.io/diffloop/demo.html), pick a sample ticket, and click **1. Generate AI Draft**.
2. Edit the flawed AI reply (or click **2. Fill Sample Fix**) and click **3. Send Reply**. DiffLoop captures the diff and automatically masks emails, phone numbers, and order IDs.
3. Click **Review in Workbench** to open [**1. Review Edits**](https://dannyz30w.github.io/diffloop/dashboard.html), optionally click **Hide "Name"** to scrub customer names, pick the mistake category, and click **Approve & Add to Test Set**.
4. Open **2. Test Sets & Export** to copy **Generated Prompt Rules** into your AI system prompt (or export CSV / JSONL / Promptfoo YAML), then open **3. Test Prompts** to verify your rules offline or against Ollama / OpenAI / Anthropic / Gemini.

### Use It on Real Websites (Chrome Extension)
1. Build and load `dist/` as an unpacked Chrome extension (`chrome://extensions` -> **Developer mode** -> **Load unpacked**).
2. Open Gmail, Zendesk, Intercom, ChatGPT, or Claude, click the DiffLoop toolbar icon to open the Side Panel, and click **Enable DiffLoop on `<hostname>`** once.
3. Work normally: whenever an AI draft is inserted or pasted into a reply box and you edit it before hitting Send, DiffLoop records the redacted diff locally into your Workbench inbox.

---

## Screenshots

### 1. Review Edits (Side-by-Side Diff, Auto-Redaction & 1-Click Name Hiding)
![DiffLoop Review Edits](./docs/screenshots/review-queue.png)

### 2. Test Sets & Export (Auto-Derived Check Rules, Prompt Rules & Multi-Format Exports)
![DiffLoop Test Sets and Export](./docs/screenshots/datasets-exports.png)

### 3. Test Prompts (Before vs. After Scorecard, Test History & Per-Case Breakdown)
![DiffLoop Test Prompts](./docs/screenshots/regression-lab.png)

---

## System Architecture

```mermaid
flowchart LR
  subgraph Host["Host Web Page (mail.google.com, zendesk.com, ...)"]
    DOM["Composer & Thread DOM"]
    CS["content.js (Single-File IIFE)\nsiteAdapters + diffEngine + piiRedactor"]
    DOM --> CS
  end

  subgraph Ext["Chrome Extension Origin (chrome-extension://)"]
    Queue["chrome.storage.local\nWrite-Ahead Queue"]
    SW["background.js\nMV3 Service Worker"]
    IDB[("IndexedDB\ndiffloop_db")]
    UI["React Workbench & Side Panel\n(BroadcastChannel sync)"]

    CS -- "chrome.runtime.sendMessage" --> SW
    CS -. "fallback when SW idle" .-> Queue
    Queue --> SW
    SW --> IDB
    IDB <--> UI
  end

  subgraph Eval["Evaluation Targets (User-Initiated)"]
    Det["Offline Deterministic Grader"]
    LLM["Local Ollama (localhost:11434)\nor OpenAI / Anthropic / Gemini API"]
    UI --> Det
    UI -- "optional live prompt & judge calls" --> LLM
  end
```

### Repository Structure

```text
src/
├── content/
│   ├── captureAgent.ts      # Passive insertion detection, floating status pill, message bridge
│   └── siteAdapters.ts      # Host-specific selectors & send-trigger rules (Gmail, Zendesk, Intercom, AI chat)
├── background/
│   └── serviceWorker.ts     # Dynamic content-script registration, queue drain, context menu, badge sync
├── core/
│   ├── piiRedactor.ts       # Idempotent regex + Luhn checksum PII redaction with sentinel masking
│   ├── diffEngine.ts        # CRLF-normalized word-level diffing and change-ratio thresholding
│   ├── capturePipeline.ts   # Shared redaction + diff builder used by content.js and sandbox
│   ├── storage.ts           # IndexedDB schema (idb), rubric derivation, key-safe export & merge import
│   ├── evalRunner.ts        # Deterministic assertion grader, live API/Ollama runner, 1-5 LLM judge
│   ├── exporters.ts         # Chat JSONL, DPO JSONL, Promptfoo YAML, formula-safe CSV, SOP Markdown
│   └── types.ts             # Data contracts across capture, storage, and evaluation modules
├── dashboard/               # 4-tab evaluation workbench (Review Queue, Datasets, Regression Lab, Settings)
├── sidepanel/               # Chrome Side Panel companion for per-origin permission grants & status
├── demo/                    # Standalone helpdesk sandbox with synthetic PII fixtures
└── shared/                  # Inline / Side-by-Side DiffViewer and shared UI utilities
tests/                       # 9 Vitest suites (unit, jsdom component, and fake-indexeddb integration tests)
```

---

## Engineering Decisions & Trade-offs

### 1. Two-Pass Vite Bundling for Manifest V3 (`vite.config.ts` + `vite.scripts.config.ts`)
Standard multi-entry Vite/Rollup builds extract shared modules (`storage.ts`, `piiRedactor.ts`, `diff`) into split ESM chunks. While extension HTML pages (`dashboard.html`, `sidepanel.html`) support `<script type="module">`, Chrome MV3 content scripts injected via `chrome.scripting` cannot resolve relative chunk imports unless internal assets are exposed to host pages via `web_accessible_resources`. DiffLoop avoids this by running a two-pass build: pass 1 builds the React HTML surfaces as standard ES modules, and pass 2 compiles `content.js` and `background.js` as self-contained single-file IIFE bundles with `inlineDynamicImports: true`.

### 2. Content-Script Origin Isolation & Write-Ahead Queue
Inside a content script, `window.indexedDB` resolves to the **host website's origin** (for example, `https://mail.google.com`), not `chrome-extension://<id>`. Writing directly to IndexedDB from `content.js` would both leak captured text into third-party site storage and make records invisible to `dashboard.html`. Instead, `captureAgent.ts` never touches IndexedDB: it sends already-redacted payloads over `chrome.runtime.sendMessage` to `background.js`. Because MV3 service workers terminate when idle, failed message deliveries fall back to an extension-scoped `chrome.storage.local` queue (`diffloop_pending_captures_queue`), which the service worker drains idempotently by capture ID before updating storage so concurrent appends are not lost.

### 3. Idempotent PII Redaction with Luhn Validation & Sentinel Masking
Sequential regex replacement on support tickets hits two common failure modes: 16-digit shipment or tracking numbers that fail credit-card validation get partially mangled by 10-digit phone regexes, and re-running redaction can double-redact existing placeholders. `piiRedactor.ts` solves both by:
- Shielding existing `[EMAIL_1]` / `[NAME_1]` tokens upfront with null-byte sentinels (`\u0000DL_EX_*\u0000`) and advancing per-category counters past existing indices, guaranteeing `redactPii(redactPii(x).redactedText)` is a strict no-op (`totalRedacted: 0`).
- Validating 13-19 digit sequences with the Luhn checksum (`isValidLuhn`) and temporarily masking Luhn-invalid long numbers (`\u0000DL_INV_*\u0000`) until SSN and phone passes finish, then restoring them untouched.
- Excluding standard technical identifiers (`ISO-`, `RFC-`, `UTF-`, `SHA-`, `CVE-`) from the ticket/order ID pattern (`[A-Z]{2,5}-\d{4,10}`).

### 4. Authoritative Site Adapters vs. Generic DOM Selectors
Generic heuristics like `/^send$/i` and `document.querySelector('article')` break on production web apps: Gmail injects invisible Unicode directional formatting characters (`\u202a`–`\u202e`) around shortcut hints (`Send (⌘Enter)`), Zendesk labels submit buttons by ticket state (`Submit as Solved`, `Submit as Pending`), and querying the first message node on a long thread grabs the oldest email instead of the customer turn being answered. `siteAdapters.ts` defines authoritative per-host adapters (so excluded Gmail buttons like `Schedule send` or `Send feedback` cannot fall through to a generic `type="submit"` rule) and uses `Node.DOCUMENT_POSITION_FOLLOWING` to pick the last customer message preceding the active reply composer.

### 5. Hybrid Deterministic Assertions + Optional LLM-as-a-Judge
Auto-deriving evaluation rules from raw word-diff fragments creates high false-negative rates when testing live LLMs that paraphrase valid answers. `deriveRubricFromCapture()` prioritizes policy windows (`30-day`, `3-5 business days`), dollar amounts, percentages, and explicit policy phrases over single tokens, and omits n-gram lexical similarity thresholds whenever concrete phrase assertions exist. For live model runs (Ollama, OpenAI, Anthropic, Gemini), users can enable a `1-5` LLM judge alongside deterministic checks: hard `mustNotContain` or `maxWords` violations always fail, while judge scores `>= 4` credit valid paraphrases and catch tone or hallucination regressions.

---

## Known Limitations

- **Unstructured PII (Personal Names & Street Addresses):** Client-side regex and Luhn checks reliably redact structured identifiers (emails, phone numbers, US SSNs, payment cards, ticket IDs, and custom blocklist terms) without bundling a multi-megabyte NER model into the extension. Free-text personal names and street addresses require manual redaction in the Review Queue (`Manual Redaction`, which detects salutation names and propagates `[NAME_*]` / `[ADDRESS_*]` replacements into any already-approved dataset cases).
- **No Centralized Multi-User Backend:** All state lives in browser `IndexedDB` (`diffloop_db`). Aggregating captures across multiple teammates relies on manual JSON export/import (`Merge Captures JSON`, which strips API keys on export and merges records without downgrading already-triaged cases) rather than real-time database sync.
- **Silent `<textarea>.value` Mutations:** Programmatic assignment to `HTMLTextAreaElement.value` does not emit DOM `input` events or trigger `MutationObserver`. `captureAgent.ts` checks for unseen bulk text on `focusin`, `pointerdown`, and prior to the first `keydown` edit, and provides a one-click `×` dismiss on the status pill if a pre-filled human draft triggers a false positive.

---

## Local Development & Setup

### Prerequisites
- Node.js 20+ and npm
- Google Chrome / Chromium (for loading the unpacked Manifest V3 extension)

### Install, Test, and Build

```bash
npm install
npm run typecheck   # tsc --noEmit (strict TypeScript)
npm test            # Vitest suite: 9 test files (unit, jsdom UI, fake-indexeddb)
npm run build       # Pass 1: HTML apps -> dist/ | Pass 2: IIFE content.js & background.js -> dist/
npm run preview     # Serve dist/ locally at http://localhost:4173
```

Local preview routes:
- `http://localhost:4173/` : Technical overview (`index.html`)
- `http://localhost:4173/demo.html` : Helpdesk sandbox with 5 synthetic ticket fixtures
- `http://localhost:4173/dashboard.html` : 4-tab evaluation workbench

### Load Unpacked Extension in Chrome

1. Run `npm run build` to generate `dist/`.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the `dist/` directory.
4. Open a supported web app (or `http://localhost:4173/demo.html`), click the DiffLoop toolbar icon to open the Side Panel, and click **Enable DiffLoop on `<hostname>`** to grant optional host permission and register `content.js`.

### Local Ollama Configuration (CORS)

Browser requests from an extension origin or static host to `http://localhost:11434` require Ollama to allow cross-origin requests:

```bash
OLLAMA_ORIGINS="*" ollama serve
```

Use **Settings -> Test Connection** in the workbench to verify reachability and model availability before starting a batch run.

## License

MIT. See [LICENSE](./LICENSE).
