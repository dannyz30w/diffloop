import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');

function readText(relPath: string): string {
  return readFileSync(resolve(ROOT, relPath), 'utf-8');
}

function extractJsonLdBlocks(html: string): Record<string, unknown>[] {
  const matches = Array.from(
    html.matchAll(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi),
  );
  return matches.map((m) => JSON.parse(m[1]) as Record<string, unknown>);
}

describe('Invisible Technical SEO, Schema.org, and MV3 CSP compliance', () => {
  it('embeds valid Schema.org JSON-LD graph on index.html with multi-typed SoftwareSourceCode', () => {
    const html = readText('index.html');
    const blocks = extractJsonLdBlocks(html);
    expect(blocks.length).toBe(1);

    const graph = blocks[0]['@graph'] as Record<string, unknown>[];
    expect(Array.isArray(graph)).toBe(true);

    const types = graph.flatMap((node) =>
      Array.isArray(node['@type']) ? (node['@type'] as string[]) : [String(node['@type'])],
    );
    expect(types).toContain('Organization');
    expect(types).toContain('ImageObject');
    expect(types).toContain('WebSite');
    expect(types).toContain('SoftwareApplication');
    expect(types).toContain('SoftwareSourceCode');
    expect(types).toContain('WebPage');
    expect(types).toContain('BreadcrumbList');
    expect(types).toContain('HowTo');
    expect(types).toContain('FAQPage');

    const software = graph.find(
      (n) => Array.isArray(n['@type']) && (n['@type'] as string[]).includes('SoftwareSourceCode'),
    );
    expect(software?.codeRepository).toBe('https://github.com/dannyz30w/diffloop');
    expect(software?.programmingLanguage).toBe('TypeScript');
    expect(software?.installUrl).toBe(
      'https://chromewebstore.google.com/detail/jgegmdfhnbcalfcbdjdkidafjfgmheaj',
    );
  });

  it('embeds valid Schema.org JSON-LD on privacy.html and uses clean canonical internal links', () => {
    const indexHtml = readText('index.html');
    const privacyHtml = readText('privacy.html');

    const privacyBlocks = extractJsonLdBlocks(privacyHtml);
    expect(privacyBlocks.length).toBe(1);
    expect(Array.isArray(privacyBlocks[0]['@graph'])).toBe(true);

    for (const html of [indexHtml, privacyHtml]) {
      expect(html).not.toMatch(/href="\.\/(index|demo|dashboard|privacy)\.html/i);
      expect(html).toContain('href="https://diffloop.vercel.app/llms.txt"');
      expect(html).toContain('rel="manifest"');
    }
  });

  it('keeps zero inline executable scripts everywhere and zero inline scripts in extension HTML', () => {
    const allHtml = ['index.html', 'privacy.html', 'demo.html', 'dashboard.html', 'sidepanel.html'];
    for (const file of allHtml) {
      const html = readText(file);
      const inlineExec = Array.from(
        html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type="application\/ld\+json")[^>]*>/gi),
      );
      expect(inlineExec, `${file} must have zero inline executable scripts`).toHaveLength(0);
    }

    const extensionHtml = ['demo.html', 'dashboard.html', 'sidepanel.html'];
    for (const file of extensionHtml) {
      const html = readText(file);
      const anyInline = Array.from(html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/gi));
      expect(anyInline, `${file} must keep zero inline script tags for MV3 purity`).toHaveLength(0);
    }
  });

  it('validates sitemap.xml, robots.txt, site.webmanifest, llms.txt, and security.txt', () => {
    const sitemap = readText('public/sitemap.xml');
    expect(sitemap).toContain('<loc>https://diffloop.vercel.app/</loc>');
    expect(sitemap).toContain('<loc>https://diffloop.vercel.app/sandbox</loc>');
    expect(sitemap).toContain('<loc>https://diffloop.vercel.app/workbench</loc>');
    expect(sitemap).toContain('<loc>https://diffloop.vercel.app/privacy</loc>');
    expect(sitemap).not.toContain('image:title');
    expect(sitemap).not.toContain('image:caption');

    const robots = readText('public/robots.txt');
    expect(robots).toContain('Sitemap: https://diffloop.vercel.app/sitemap.xml');
    expect(robots).toContain('OAI-SearchBot');
    expect(robots).toContain('PerplexityBot');
    expect(robots).toContain('ClaudeBot');

    const manifest = JSON.parse(readText('public/site.webmanifest')) as Record<string, unknown>;
    expect(manifest.short_name).toBe('DiffLoop');
    expect(manifest.start_url).toBe('/workbench');

    const llms = readText('public/llms.txt');
    const llmsFull = readText('public/llms-full.txt');
    expect(llms).toContain('https://diffloop.vercel.app/llms-full.txt');
    expect(llmsFull).toContain('eng_1.4.0_f5e7a34a');

    const securityTxt = readText('public/.well-known/security.txt');
    expect(securityTxt).toContain('Canonical: https://diffloop.vercel.app/.well-known/security.txt');
  });

  it('contains zero em dashes or en dashes across SEO metadata and crawler files', () => {
    const files = [
      'index.html',
      'privacy.html',
      'demo.html',
      'dashboard.html',
      'public/llms.txt',
      'public/llms-full.txt',
      'public/sitemap.xml',
      'public/site.webmanifest',
      'src/seo/structuredData.ts',
    ];
    for (const file of files) {
      const content = readText(file);
      expect(content, `${file} must not contain em/en dashes`).not.toMatch(/[—–]/);
    }
  });
});
