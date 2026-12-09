# DiffLoop — 60-Second YC Demo Script

**Hook (0:00–0:10)**
"Every support team uses AI drafts in Zendesk or Gmail—and every day, frontline reps fix bad AI replies and hit send. That company expertise disappears into the ether. We built DiffLoop to turn those everyday edits into a private regression eval suite with zero backend infrastructure."

**1. Interactive Support Desk & On-Device PII Redaction (0:10–0:25)**
- Open `http://localhost:4173/demo.html` (or show the Chrome Extension Side Panel on a support tab).
- Select Ticket #1 (*Refund Policy Exception — 22 Days*) containing `sarah.chen@example.com`, `555-019-2834`, and `ORD-88421`.
- Click **Generate AI Draft** — point out the AI citing an outdated *14-day final sale* policy.
- Edit the reply to issue a *30-day full refund (3-5 business days)* while leaving Sarah's email, phone, and order ID in the text, then click **Send Reply**.
- Point to the toast: *"Captured locally! PII items scrubbed on-device — zero user text ever left the browser."*

**2. 1-Click QA Triage & SOP Compilation (0:25–0:42)**
- Click **Review in QA Workbench** (`dashboard.html`).
- Show the **Review Queue**: point out the green PII Shield badge (`[EMAIL_1]`, `[PHONE_1]`, `[ORDER_1]`—zero raw PII stored) and the crisp red/green word-level diff.
- Press `1` (or click **Wrong Policy**), type a quick QA note (`Policy updated to 30 days`), and press `Enter` (**Approve to Dataset**).
- Briefly flash **Datasets & Exports**: show auto-derived deterministic rubric checks (`mustContain: 30-day, full refund`, `mustNotContain: 14 days`) plus 1-click JSONL, formula-safe CSV, and paste-ready SOP Rules Markdown.

**3. Regression Lab Before-vs-After Scorecard (0:42–0:60)**
- Switch to **Regression Lab**, select the dataset in **Offline Rubric Simulator** (or Local Ollama `$0`), and click **Run Eval**.
- Show the scorecard: **0% Baseline Pass Rate → 100% Candidate Pass Rate (+100% delta)**.
- Close: *"DiffLoop runs 100% client-side in Chrome MV3 + IndexedDB—$0 servers, zero instrumentation, instant regression safety."*
