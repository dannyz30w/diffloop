// Injects invisible Schema.org structured data strictly on web origins (never inside chrome-extension://)
// while keeping zero inline <script> blocks in HTML for strict MV3 CSP compliance.
if (typeof window !== 'undefined' && (window.location.protocol === 'https:' || window.location.protocol === 'http:')) {
  const existing = document.getElementById('diffloop-jsonld');
  if (!existing) {
    const script = document.createElement('script');
    script.id = 'diffloop-jsonld';
    script.type = 'application/ld+json';
    script.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: 'DiffLoop',
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'Chrome, Web',
      softwareVersion: '1.4.0',
      url: 'https://diffloop.vercel.app/',
      downloadUrl: 'https://github.com/dannyz30w/diffloop/releases/latest',
      codeRepository: 'https://github.com/dannyz30w/diffloop',
      license: 'https://opensource.org/licenses/MIT',
      image: 'https://diffloop.vercel.app/og-preview.png',
      screenshot: 'https://diffloop.vercel.app/og-preview.png',
      description:
        'Open-source Chrome Manifest V3 extension and local-first AI QA workbench that captures edits to AI drafts across Gmail, Zendesk, Gorgias, Intercom, Freshdesk, Front, ChatGPT, and Claude, redacts structured PII client-side, syncs teams via private Google Sheets or GitHub repos, and compiles prompt rules, DPO pairs, Promptfoo YAML, and regression tests.',
      featureList: [
        'Passive capture of native and pasted AI draft edits across Gmail, Zendesk, Gorgias, Intercom, Freshdesk, Front, ChatGPT, and Claude',
        'Client-side idempotent PII redaction with Luhn credit-card validation before persistence',
        'Free BYO team sync via private Google Sheet Apps Script, webhook, or private GitHub repository',
        'Exports to Chat JSONL, DPO preference pairs, Promptfoo YAML, formula-safe CSV, and compiled prompt rules',
        'Rule conflict and golden regression checks before approving edits, plus One-Off negative controls and 30-day stale rule pruning',
        'Batch check multiple pasted AI drafts with client-side PII redaction alongside offline checks and live Ollama, OpenAI, Anthropic, and Gemini runs',
      ],
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
    });
    document.head.appendChild(script);
  }
}
