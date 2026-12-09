# DiffLoop — Persistent Workspace Rules & Engineering Guardrails

## 1. Hard Constraints (Never Violate)
- **$0 Forever Infrastructure**: ZERO paid services, ZERO credit-card free trials, ZERO cloud backend servers, ZERO auth providers, ZERO remote CDN scripts, ZERO runtime API keys owned by us.
- **Privacy by Architecture**: 100% client-side (Chrome Extension MV3 + IndexedDB + `chrome.storage.local`). No user text leaves the browser unless the user explicitly runs a BYOK eval against their own endpoint (local Ollama at `http://localhost:11434`, OpenAI, Anthropic, or Gemini).
- **Zero-Nag UX**: Never block a frontline worker from sending a message and never force them to type a reason at send time.
- **Anti-Falsification Policy**: Never stub modules with `TODO` comments, never hardcode passing test states, never skip or weaken failing assertions, and never report completion until every check in the verification gate passes with exit code 0.

## 2. Manifest V3 Guardrails
- Never use `eval()`, `new Function()`, or inline `<script>` blocks in any HTML page (strict MV3 CSP: `script-src 'self'; object-src 'self';`).
- Always use `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` (NEVER `openPanelOnActionIconClick`).
- Bundle `content.js` and `background.js` as self-contained single-file IIFE bundles via `vite.scripts.config.ts` so Chrome MV3 content scripts and service workers NEVER break on relative ES module chunk imports.
- Never attach capture listeners to `<input type="password">`, `<input type="hidden">`, or non-allowlisted domains.

## 3. Verification Gate
`npm run typecheck && npm test && npm run build` must pass with exit code 0 after every phase.
