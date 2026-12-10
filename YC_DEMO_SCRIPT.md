# DiffLoop — 60-Second YC Demo Video Script (Real Gmail / Support Tab)

**Prep Before Recording (30 seconds)**
- Load the unpacked extension from `dist/` (`chrome://extensions` → **Load unpacked**).
- Open a real **Gmail** thread (`mail.google.com`) with a test customer email asking for a refund on `ORD-88421` 22 days after delivery (include a test phone number like `555-019-2834`).
- Open the DiffLoop **Side Panel** once and click **Enable DiffLoop on `mail.google.com`** so the green **Armed on `mail.google.com` (Passive mode)** indicator is visible.

---

**Hook (0:00–0:10)**
"Every support team uses AI drafts in Gmail or Zendesk—and every day, frontline reps fix bad AI replies and hit send. That company expertise disappears forever. DiffLoop passively turns those everyday edits into a private regression eval suite with zero backend infrastructure."

**1. Live Passive Capture on Real Gmail — Zero Hotkeys (0:10–0:26)**
- On the live **Gmail** tab (with the DiffLoop Side Panel open on the right showing `Armed on mail.google.com`), insert or paste an AI reply draft citing an outdated *14-day final sale* policy.
- Point briefly to the subtle bottom-left pill: *"DiffLoop passively detected the AI draft insertion—no hotkeys, no SDKs."*
- Edit the reply in Gmail's composer to honor the *30-day full refund (3–5 business days)* policy and click Gmail's native **Send** button (`Send (⌘Enter)`).
- Point to the Side Panel updating live with the new capture: *"Captured on send, and structured PII—emails, phones, order IDs—was scrubbed on-device before touching storage."*

**2. 1-Click QA Triage, Name Scrub & Exports (0:26–0:43)**
- Click **Open Full QA Workbench** in the Side Panel.
- In **Review Queue**, show the Side-by-Side diff (`[EMAIL_1]`, `[PHONE_1]`, `[ORDER_1]`), click **`Scrub "Sarah" → [NAME]`** in 1 click, press `1` (**Wrong Policy**), and press `Enter` (**Approve to Dataset**).
- Click **Datasets & Exports**: flash the auto-derived policy checks (`mustContain: 30-day, 3-5 business days, full refund`; `mustNotContain: 14 days, all sales are final`) plus 1-click **DPO Pairs JSONL**, **Promptfoo YAML**, and **Dataset-Scoped SOP Rules**.

**3. Live Before-vs-After Regression Scorecard (0:43–0:60)**
- Switch to **Regression Lab**, select **Local Ollama ($0)** or **BYOK OpenAI** with **LLM-as-a-Judge (1–5)** enabled, click **Insert Dataset SOP Rules** into the Candidate Prompt, and run the eval (or show the `Run #1 → Run #2` **`+1 Fixed (FAIL → PASS)`** comparison).
- Close: *"DiffLoop runs 100% client-side in Chrome MV3—$0 servers, zero engineering integration, turning frontline edits into regression-proof AI."*
