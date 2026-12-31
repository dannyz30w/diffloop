// Injects route-aware Schema.org JSON-LD structured data strictly on web origins
// (never inside chrome-extension://) while keeping zero inline <script> blocks in extension HTML.
if (
  typeof window !== 'undefined' &&
  (window.location.protocol === 'https:' || window.location.protocol === 'http:')
) {
  const existing = document.getElementById('diffloop-jsonld');
  if (!existing) {
    const path = window.location.pathname.toLowerCase();
    const isSandbox = path.includes('sandbox') || path.includes('demo.html');
    const isWorkbench = path.includes('workbench') || path.includes('dashboard.html');
    const isPrivacy = path.includes('privacy');

    const organizationNode = {
      '@type': 'Organization',
      '@id': 'https://diffloop.vercel.app/#organization',
      name: 'DiffLoop',
      url: 'https://diffloop.vercel.app/',
      logo: {
        '@type': 'ImageObject',
        url: 'https://diffloop.vercel.app/icons/icon-128.png',
        width: 128,
        height: 128,
      },
      sameAs: ['https://github.com/dannyz30w/diffloop'],
    };

    const primaryImageNode = {
      '@type': 'ImageObject',
      '@id': 'https://diffloop.vercel.app/#primaryimage',
      url: 'https://diffloop.vercel.app/og-preview.png',
      contentUrl: 'https://diffloop.vercel.app/og-preview.png',
      width: 1200,
      height: 630,
      encodingFormat: 'image/png',
    };

    const softwareApp = {
      '@type': ['SoftwareApplication', 'SoftwareSourceCode'],
      '@id': 'https://diffloop.vercel.app/#software',
      name: 'DiffLoop',
      alternateName: 'DiffLoop AI QA Workbench',
      applicationCategory: 'DeveloperApplication',
      applicationSubCategory: 'AI Evaluation and Prompt QA',
      operatingSystem: 'Chrome, Chromium, Web',
      browserRequirements: 'Requires a Chromium-based browser or modern web browser with IndexedDB',
      programmingLanguage: 'TypeScript',
      runtimePlatform: 'Chrome Manifest V3',
      softwareVersion: '1.4.3',
      datePublished: '2026-12-20',
      dateModified: '2026-12-30',
      isAccessibleForFree: true,
      url: 'https://diffloop.vercel.app/',
      downloadUrl: 'https://chromewebstore.google.com/detail/jgegmdfhnbcalfcbdjdkidafjfgmheaj',
      installUrl: 'https://chromewebstore.google.com/detail/jgegmdfhnbcalfcbdjdkidafjfgmheaj',
      codeRepository: 'https://github.com/dannyz30w/diffloop',
      license: 'https://opensource.org/licenses/MIT',
      author: { '@id': 'https://diffloop.vercel.app/#organization' },
      image: { '@id': 'https://diffloop.vercel.app/#primaryimage' },
      screenshot: { '@id': 'https://diffloop.vercel.app/#primaryimage' },
      sameAs: [
        'https://chromewebstore.google.com/detail/jgegmdfhnbcalfcbdjdkidafjfgmheaj',
        'https://github.com/dannyz30w/diffloop',
      ],
      description:
        'Open-source Chrome Manifest V3 extension and local-first AI QA workbench that captures edits to AI drafts across Gmail, Zendesk, Gorgias, Intercom, Freshdesk, Front, ChatGPT, and Claude, redacts structured PII client-side, filters ungrounded lookup facts out of DPO pairs, pins deterministic CI replay hashes, and runs local Ollama or BYOK prompt regression tests.',
      featureList: [
        'Passive capture of native and pasted AI draft edits across Gmail, Zendesk, Gorgias, Intercom, Freshdesk, Front, ChatGPT, and Claude',
        'Client-side idempotent PII redaction with strict Luhn credit-card validation before IndexedDB storage',
        'Blocking same-scope conflict checks and soft cross-scope warnings with Rule Scopes',
        'One-Off negative controls and safe Keep/Drop stale rule review with exact last-fired dates',
        'Automatic ungrounded lookup fact filtering for DPO preference pairs JSONL',
        'Pinned deterministic engine version hash and 1-click CI Replay Gate for Promptfoo YAML and JSONL exports',
        'Batch draft checking with client-side PII masking plus local Ollama, OpenAI, Anthropic, and Gemini regression runs',
        'Optional free BYO team sync via private Google Sheet Apps Script, webhook, or private GitHub repository with pre-upload redacted diff preview',
      ],
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
    };

    const websiteNode = {
      '@type': 'WebSite',
      '@id': 'https://diffloop.vercel.app/#website',
      name: 'DiffLoop',
      url: 'https://diffloop.vercel.app/',
      publisher: { '@id': 'https://diffloop.vercel.app/#organization' },
      inLanguage: 'en-US',
    };

    const pageName = isSandbox
      ? 'DiffLoop 30-Second Browser Sandbox'
      : isWorkbench
        ? 'DiffLoop Local AI QA Workbench'
        : isPrivacy
          ? 'DiffLoop Privacy Policy'
          : 'DiffLoop Overview';

    const pageUrl = isSandbox
      ? 'https://diffloop.vercel.app/sandbox'
      : isWorkbench
        ? 'https://diffloop.vercel.app/workbench'
        : isPrivacy
          ? 'https://diffloop.vercel.app/privacy'
          : 'https://diffloop.vercel.app/';

    const breadcrumbs = {
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: 'DiffLoop',
          item: 'https://diffloop.vercel.app/',
        },
        ...(isSandbox || isWorkbench || isPrivacy
          ? [
              {
                '@type': 'ListItem',
                position: 2,
                name: pageName,
                item: pageUrl,
              },
            ]
          : []),
      ],
    };

    const graph: Record<string, unknown>[] = [
      organizationNode,
      primaryImageNode,
      websiteNode,
      softwareApp,
      {
        '@type': 'WebPage',
        '@id': `${pageUrl}#webpage`,
        url: pageUrl,
        name: pageName,
        datePublished: '2026-12-20',
        dateModified: '2026-12-30',
        isPartOf: { '@id': 'https://diffloop.vercel.app/#website' },
        about: { '@id': 'https://diffloop.vercel.app/#software' },
        primaryImageOfPage: { '@id': 'https://diffloop.vercel.app/#primaryimage' },
        inLanguage: 'en-US',
      },
      breadcrumbs,
    ];

    const script = document.createElement('script');
    script.id = 'diffloop-jsonld';
    script.type = 'application/ld+json';
    script.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': graph,
    });
    document.head.appendChild(script);
  }
}
