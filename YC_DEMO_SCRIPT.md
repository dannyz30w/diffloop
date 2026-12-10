# DiffLoop — 60-Second YC Demo Script (v1.2)

**Hook (0:00–0:10)**
"Every support team uses AI drafts in Zendesk or Gmail—and every day, frontline reps fix bad AI replies and hit send. That company expertise disappears into the ether. We built DiffLoop to passively turn those everyday edits into a private regression eval suite with zero backend infrastructure."

**1. Passive Capture & On-Device Structured PII Shield (0:10–0:25)**
- Open `http://localhost:4173/demo.html` (or show the Chrome Extension Side Panel armed on a live Gmail/ChatGPT tab).
- Select Ticket #1 (*Refund Policy Exception — 22 Days*) containing `sarah.chen@example.com`, `555-019-2834`, and `ORD-88421`.
- Click **Generate AI Draft** — point out the AI citing an outdated *14-day final sale* policy.
- Fix the reply to issue a *30-day full refund (3-5 business days)* while leaving Sarah's email, phone, and order ID in the text, then click **Send Reply**.
- Point to the toast: *"Captured locally! Structured PII items (emails, phones, SSNs, Luhn cards, order IDs) scrubbed on-device — zero user text ever left the browser."*

**2. 1-Click QA Triage, Team Merge & High-Signal Rubrics (0:25–0:42)**
- Click **Review in QA Workbench** (`dashboard.html`).
- Show the **Review Queue**: point out the green PII Shield badge (`[EMAIL_1]`, `[PHONE_1]`, `[ORDER_1]`) and the crisp red/green word-level diff.
- Press `1` (**Wrong Policy**), type a quick QA note (`Policy updated to 30 days`), and press `Enter` (**Approve to Dataset**).
- Briefly flash **Datasets & Exports**: show the high-signal auto-derived policy checks (`mustContain: 30-day, full refund`, `mustNotContain: 14 days`—zero greeting filler) plus 1-click JSONL, formula-safe CSV, paste-ready SOP Rules Markdown, and key-stripped **Merge Team Captures JSON** for multi-rep teams.

**3. Regression Lab: Rubric Sanity Check & Live Model Scorecards (0:42–0:60)**
- Switch to **Regression Lab**:
  - First show **Offline Rubric Sanity Check & Draft Tester ($0 / Zero Network)**—verifies the rubric rejects the bad AI draft or grades any pasted candidate draft instantly with zero API calls.
  - Switch to **Local Ollama ($0)** or **BYOK Live Model**, click **Insert Compiled SOP Rules** into the Candidate System Prompt, run the live comparison, and point to the **Saved Eval Run History** trend bar showing the before-vs-after pass-rate jump.
- Close: *"DiffLoop runs 100% client-side in Chrome MV3 + extension-isolated IndexedDB—$0 servers, zero instrumentation, instant regression safety."*
