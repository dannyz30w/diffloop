// Keeps clean canonical web routes (/sandbox, /workbench, /privacy, /) intact for web SEO crawlers,
// while transparently falling back to relative .html files inside chrome-extension:// or file://.
export function installExtensionRouteFallback(): void {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    window.location.protocol === 'https:' ||
    window.location.protocol === 'http:'
  ) {
    return;
  }

  const ROUTE_FALLBACKS: Record<string, string> = {
    '/': './index.html',
    '/sandbox': './demo.html',
    '/workbench': './dashboard.html',
    '/privacy': './privacy.html',
  };

  const rewriteLinks = () => {
    for (const anchor of Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
      const raw = anchor.getAttribute('href') || '';
      const [base, hash] = raw.split('#');
      const mapped = ROUTE_FALLBACKS[base];
      if (mapped) {
        anchor.setAttribute('href', hash ? `${mapped}#${hash}` : mapped);
      }
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', rewriteLinks, { once: true });
  } else {
    rewriteLinks();
  }
}

installExtensionRouteFallback();
