<div align="center">
  <img src="./public/icons/icon-128.png" alt="DiffLoop" width="68" height="68" />
  <h1>DiffLoop</h1>
  <p>
    <strong>Turn human edits to AI drafts into reusable prompt rules and local regression tests.</strong>
  </p>
  <p>
    <a href="https://diffloop.vercel.app/sandbox"><strong>Try Interactive Sandbox</strong></a>
    &nbsp;&middot;&nbsp;
    <a href="https://diffloop.vercel.app/workbench"><strong>Open Workbench</strong></a>
    &nbsp;&middot;&nbsp;
    <a href="https://diffloop.vercel.app">Overview</a>
    &nbsp;&middot;&nbsp;
    <a href="#how-to-use">How to Use</a>
    &nbsp;&middot;&nbsp;
    <a href="#system-architecture">Architecture</a>
  </p>
  <p>
    <a href="https://github.com/dannyz30w/diffloop/actions/workflows/deploy-pages.yml"><img src="https://github.com/dannyz30w/diffloop/actions/workflows/deploy-pages.yml/badge.svg" alt="CI &amp; Deploy GitHub Pages" /></a>
    <img src="https://img.shields.io/badge/TypeScript-5.8-18181b?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.8" />
    <img src="https://img.shields.io/badge/React-19-18181b?style=flat-square&logo=react&logoColor=white" alt="React 19" />
    <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-18181b?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome Manifest V3" />
    <img src="https://img.shields.io/badge/Tests-33%20passing-18181b?style=flat-square" alt="33 tests passing" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-18181b?style=flat-square" alt="MIT License" /></a>
  </p>
</div>

<br />

<p align="center">
  <a href="https://diffloop.vercel.app/workbench">
    <img src="./docs/screenshots/review-queue.png" alt="DiffLoop Review Edits Workbench" width="100%" />
  </a>
</p>

DiffLoop is a Chrome Manifest V3 extension and browser-based evaluation workbench built with TypeScript, React, Vite, and IndexedDB. Whenever a user edits an AI-generated reply in **Gmail**, **Zendesk**, **Gorgias**, **Intercom**, **ChatGPT**, or **Claude**, DiffLoop captures the word-level diff locally, redacts structured PII client-side before persistence, and compiles approved corrections into prompt rules, exportable datasets, and before-vs-after regression tests.

---

## Interface Walkthrough

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://diffloop.vercel.app/sandbox">
        <img src="./docs/screenshots/sandbox.png" alt="Guided 3-Step Sandbox" width="100%" />
      </a>
      <br />
      <strong>Guided Practice Sandbox:</strong> Try the full 3-step capture &amp; PII redaction loop in 30 seconds without installing anything.
    </td>
    <td width="50%" valign="top">
      <a href="https://diffloop.vercel.app/workbench">
        <img src="./docs/screenshots/review-queue.png" alt="1. Review Edits" width="100%" />
      </a>
      <br />
      <strong>1. Review Edits:</strong> Side-by-side word diff, automatic PII masking, 1-click name hiding, and keyboard triage (<code>J/K</code>, <code>1-6</code>, <code>Enter</code>).
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://diffloop.vercel.app/workbench">
        <img src="./docs/screenshots/datasets-exports.png" alt="2. Test Sets and Export" width="100%" />
      </a>
      <br />
      <strong>2. Test Sets &amp; Export:</strong> Auto-derived pass/fail phrase checks, paste-ready prompt rules, CSV, Chat JSONL, DPO pairs, and Promptfoo YAML.
    </td>
    <td width="50%" valign="top">
      <a href="https://diffloop.vercel.app/workbench">
        <img src="./docs/screenshots/regression-lab.png" alt="3. Test Prompts" width="100%" />
      </a>
      <br />
      <strong>3. Test Prompts:</strong> Offline quick checks or live before-vs-after prompt regressions via local Ollama, OpenAI, Anthropic, or Gemini with optional 1 to 5 AI grading.
    </td>
  </tr>
</table>

---

## How to Use

<table>
  <tr>
    <th width="50%" align="left">Option A · Try It in 30 Seconds (No Install)</th>
    <th width="50%" align="left">Option B · Use Daily on Real Websites (Chrome)</th>
  </tr>
  <tr>
    <td valign="top">
      <ol>
        <li>Open the <a href="https://diffloop.vercel.app/sandbox"><strong>Practice Sandbox</strong></a> and click <strong>1. Generate AI Draft</strong> on any sample ticket.</li>
        <li>Edit the flawed reply (or click <strong>2. Fill Sample Fix</strong>) and hit <strong>3. Send Reply</strong>.</li>
        <li>Click <strong>Review in Workbench</strong> to inspect the redacted diff, hide customer names if needed, pick the mistake type, and click <strong>Approve &amp; Add to Test Set</strong>.</li>
        <li>Open <strong>2. Test Sets &amp; Export</strong> to copy <strong>Generated Prompt Rules</strong>, then verify in <strong>3. Test Prompts</strong>.</li>
      </ol>
    </td>
    <td valign="top">
      <ol>
        <li>Download the latest <a href="https://github.com/dannyz30w/diffloop/releases/latest"><strong>extension .zip from Releases</strong></a> (or build <code>dist/</code> with <code>npm install &amp;&amp; npm run build</code>), unzip it, and load the folder at <code>chrome://extensions</code> (enable <strong>Developer mode</strong> &rarr; <strong>Load unpacked</strong>).</li>
        <li>Open Gmail, Zendesk, Gorgias, Intercom, ChatGPT, or Claude, click the <strong>DiffLoop</strong> toolbar icon, and click <strong>Enable DiffLoop on this site</strong> once.</li>
        <li>Work normally: bulk AI draft insertions are snapshotted automatically and diffed on Send with emails, phones, cards, SSNs, and order IDs redacted locally.</li>
        <li>Triage edits in the Workbench, copy updated rules into your AI instructions, and re-run regression tests when prompts change.</li>
      </ol>
    </td>
  </tr>
</table>

---

## Capabilities at a Glance

| Layer | Implementation |
| :--- | :--- |
| **Passive DOM Capture** | Authoritative site adapters for **Gmail**, **Zendesk**, **Gorgias**, **Intercom**, **ChatGPT**, and **Claude** (`src/content/siteAdapters.ts`) plus bulk-insertion heuristics (`src/content/captureAgent.ts`) |
| **Client-Side Privacy** | Deterministic, idempotent regex + Luhn checksum redaction for emails, phones, SSNs, credit cards, order IDs, and custom words (`src/core/piiRedactor.ts`), plus 1-click manual `[NAME_*]` / `[ADDRESS_*]` scrubbing |
| **Local Storage & Sharing** | Browser `IndexedDB` (`diffloop_db`) via `idb` with key-stripped JSON backup export and non-destructive teammate merge import (`src/core/storage.ts`) |
| **Exports & Evaluation** | Chat JSONL, DPO preference pairs, Promptfoo CI YAML, formula-safe RFC-4180 CSV, compiled SOP Markdown (`src/core/exporters.ts`), plus offline deterministic checks and live Ollama / OpenAI / Anthropic / Gemini runs with optional 1 to 5 LLM-as-a-Judge grading (`src/core/evalRunner.ts`) |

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

<details>
<summary><strong>Repository Structure</strong></summary>

```text
src/
├── content/
│   ├── captureAgent.ts      # Passive insertion detection, floating status pill, message bridge
│   └── siteAdapters.ts      # Host-specific selectors & send-trigger rules (Gmail, Zendesk, Gorgias, Intercom, AI chat)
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
├── dashboard/               # 4-tab workbench (Review Edits, Test Sets & Export, Test Prompts, Settings) + Quick Start guide
├── sidepanel/               # Chrome Side Panel companion for per-origin permission grants & status
├── demo/                    # Guided 3-step practice sandbox with synthetic PII fixtures
└── shared/                  # Inline / Side-by-Side DiffViewer and shared UI utilities
tests/                       # 9 Vitest suites (unit, jsdom component, and fake-indexeddb integration tests)
```

</details>

---

## Engineering Decisions & Trade-offs

### 1. Two-Pass Vite Bundling for Manifest V3 (`vite.config.ts` + `vite.scripts.config.ts`)
Standard multi-entry Vite/Rollup builds extract shared modules (`storage.ts`, `piiRedactor.ts`, `diff`) into split ESM chunks. While extension HTML pages (`dashboard.html`, `sidepanel.html`) support `<script type="module">`, Chrome MV3 content scripts injected via `chrome.scripting` cannot resolve relative chunk imports unless internal assets are exposed to host pages via `web_accessible_resources`. DiffLoop avoids this with a two-pass build: pass 1 compiles the React HTML surfaces as ES modules, and pass 2 bundles `content.js` and `background.js` as self-contained single-file IIFEs (`inlineDynamicImports: true`).

### 2. Content-Script Origin Isolation & Write-Ahead Queue
Inside a content script, `window.indexedDB` resolves to the **host website's origin** (for example, `https://mail.google.com`), not `chrome-extension://<id>`. Writing directly to IndexedDB from `content.js` would both leak captured text into third-party site storage and make records invisible to `dashboard.html`. Instead, `captureAgent.ts` never touches IndexedDB: it forwards redacted payloads over `chrome.runtime.sendMessage` to `background.js`. Because MV3 service workers terminate when idle, failed deliveries fall back to an extension-scoped `chrome.storage.local` queue (`diffloop_pending_captures_queue`), which the service worker drains idempotently by capture ID so concurrent appends are never lost.

### 3. Idempotent PII Redaction with Luhn Validation & Sentinel Masking
Sequential regex replacement on support tickets hits two failure modes: 16-digit tracking numbers that fail credit-card validation get partially mangled by 10-digit phone regexes, and re-running redaction can double-redact existing placeholders. `piiRedactor.ts` solves both by:
- Shielding existing `[EMAIL_1]` / `[NAME_1]` tokens upfront with null-byte sentinels (`\u0000DL_EX_*\u0000`) and advancing counters past existing indices so `redactPii(redactPii(x).redactedText)` is a strict no-op (`totalRedacted: 0`).
- Validating 13 to 19 digit sequences with the Luhn checksum (`isValidLuhn`) and temporarily masking Luhn-invalid long numbers (`\u0000DL_INV_*\u0000`) while SSN and phone passes run, then restoring them untouched.
- Excluding standard technical prefixes (`ISO-`, `RFC-`, `UTF-`, `SHA-`, `CVE-`) from the ticket/order ID pattern (`[A-Z]{2,5}-\d{4,10}`).

### 4. Authoritative Site Adapters vs. Generic DOM Selectors
Generic heuristics like `/^send$/i` and `document.querySelector('article')` break on production web apps: Gmail injects invisible Unicode directional formatting characters (`\u202a` to `\u202e`) around shortcut hints (`Send (⌘Enter)`), Zendesk labels submit buttons by ticket state (`Submit as Solved`, `Submit as Pending`), Gorgias distinguishes customer replies (`Send & Close`) from internal teammate notes (`Add internal note`), and querying the first message node grabs the oldest email instead of the customer turn being answered. `siteAdapters.ts` enforces authoritative per-host rules (preventing excluded buttons like `Schedule send`, `Send feedback`, or `Add internal note` from falling through to a generic `type="submit"` rule) and uses `Node.DOCUMENT_POSITION_FOLLOWING` to extract the last message preceding the active composer.

### 5. Hybrid Deterministic Assertions + Optional LLM-as-a-Judge
Auto-deriving rules from raw word-diff fragments creates high false-negative rates when live LLMs paraphrase valid answers. `deriveRubricFromCapture()` prioritizes policy windows (`30-day`, `3-5 business days`), dollar amounts, percentages, and explicit policy phrases over single tokens, and omits n-gram similarity thresholds whenever phrase assertions exist. On live runs (Ollama, OpenAI, Anthropic, Gemini), an optional `1 to 5` LLM judge runs alongside deterministic checks: hard `mustNotContain` or `maxWords` violations always fail, while judge scores `>= 4` credit valid paraphrases and catch tone or hallucination regressions.

---

## Known Limitations

- **Unstructured PII (Personal Names & Street Addresses):** Client-side regex and Luhn checks reliably scrub structured identifiers (emails, phones, SSNs, payment cards, ticket IDs, and custom words) without shipping a multi-megabyte NER model inside the extension bundle. Free-text personal names and street addresses can be scrubbed in 1 click via **Hide "Name"** / **Hide custom word** in **1. Review Edits**, which propagates `[NAME_*]` / `[ADDRESS_*]` replacements into linked dataset cases.
- **No Centralized Multi-User Backend:** All state lives in browser `IndexedDB` (`diffloop_db`). Sharing captures across teammates relies on exporting and non-destructively merging JSON files (`Merge Teammate File`, with API keys automatically stripped on export) rather than real-time server sync.
- **Silent `<textarea>.value` Mutations:** Programmatic assignment to `HTMLTextAreaElement.value` does not fire DOM `input` events or trigger `MutationObserver`. `captureAgent.ts` snapshots unseen bulk text on `focusin`, `pointerdown`, and prior to the first `keydown` mutation, with a one-click `×` dismiss on the status pill for pre-filled human drafts.

---

## Local Development & Setup

```bash
npm install
npm run typecheck   # tsc --noEmit (strict TypeScript)
npm test            # 9 Vitest suites (33 tests: unit, jsdom UI, fake-indexeddb)
npm run build       # Pass 1: HTML views -> dist/ | Pass 2: IIFE content.js & background.js -> dist/
npm run preview     # Serve dist/ locally at http://localhost:4173
```

**Local Ollama (CORS):** Browser requests to `http://localhost:11434` require Ollama to allow cross-origin requests:

```bash
OLLAMA_ORIGINS="*" ollama serve
```

Use **Settings &rarr; Test** in the workbench to verify reachability before starting a batch run.

## License

MIT (see [LICENSE](./LICENSE)).
