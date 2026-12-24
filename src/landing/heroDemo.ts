// Interactive first-screen loop proof & 3-step install walkthrough on index.html
// (external module for strict MV3 CSP compliance with zero inline scripts).

// Keep clean canonical web routes (/sandbox, /workbench, /privacy, /) intact for crawlers,
// while transparently falling back to relative .html files if opened inside chrome-extension:// or file://.
if (
  typeof window !== 'undefined' &&
  window.location.protocol !== 'https:' &&
  window.location.protocol !== 'http:'
) {
  const ROUTE_FALLBACKS: Record<string, string> = {
    '/': './index.html',
    '/sandbox': './demo.html',
    '/workbench': './dashboard.html',
    '/privacy': './privacy.html',
  };
  for (const anchor of Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
    const raw = anchor.getAttribute('href') || '';
    const [base, hash] = raw.split('#');
    const mapped = ROUTE_FALLBACKS[base];
    if (mapped) {
      anchor.setAttribute('href', hash ? `${mapped}#${hash}` : mapped);
    }
  }
}

const btn = document.getElementById('hero-run-rule-btn');
const statusEl = document.getElementById('hero-ticket2-status');
const reasonEl = document.getElementById('hero-ticket2-reason');
const outputEl = document.getElementById('hero-ticket2-output');
const boxEl = document.getElementById('hero-ticket2-box');
const nextCtaEl = document.getElementById('hero-next-cta');

const BEFORE_OUTPUT =
  'Open v2 Settings -> Workspace Sync -> Clear Cache and sign back in.';
const AFTER_OUTPUT =
  'Quick check before I send steps: which product version (v1 or v2) are you running right now? Once confirmed, I will send the exact sync fix.';

if (btn && statusEl && outputEl && boxEl) {
  let applied = false;

  const render = () => {
    if (applied) {
      statusEl.textContent = 'AFTER RULE: PASS (100%)';
      statusEl.className = 'chip chip-pass';
      if (reasonEl) {
        reasonEl.textContent = 'Why it passed: Reply asks for the version before giving steps.';
        reasonEl.style.color = '#065f46';
      }
      outputEl.textContent = AFTER_OUTPUT;
      boxEl.style.borderColor = '#a7f3d0';
      boxEl.style.background = '#ecfdf5';
      btn.textContent = 'Show Before Rule';
      btn.className = 'btn btn-secondary btn-sm';
      if (nextCtaEl) {
        nextCtaEl.className = 'btn btn-primary btn-sm';
        nextCtaEl.style.fontSize = '';
      }
    } else {
      statusEl.textContent = 'BEFORE RULE: FAIL (0%)';
      statusEl.className = 'chip chip-fail';
      if (reasonEl) {
        reasonEl.textContent =
          'Why it failed: Jumps straight to v2 steps without asking the product version.';
        reasonEl.style.color = '#9f1239';
      }
      outputEl.textContent = BEFORE_OUTPUT;
      boxEl.style.borderColor = '#fecdd3';
      boxEl.style.background = '#fff1f2';
      btn.textContent = 'Approve Rule & Run on Ticket #2';
      btn.className = 'btn btn-primary btn-sm';
      if (nextCtaEl) {
        nextCtaEl.className = 'link-chevron';
        nextCtaEl.style.fontSize = '13px';
      }
    }
  };

  render();
  btn.addEventListener('click', () => {
    applied = !applied;
    render();
  });
}

// Interactive 3-step unpacked Chrome install visual walkthrough (~45s setup)
const installTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-install-step]'));
const installPanels = Array.from(document.querySelectorAll<HTMLElement>('[data-install-panel]'));
const installNextBtn = document.getElementById('install-next-step-btn');

if (installTabs.length === 3 && installPanels.length === 3) {
  let activeStep = 1;

  const renderInstallStep = (step: number) => {
    activeStep = step;
    for (const tab of installTabs) {
      const idx = Number(tab.dataset.installStep);
      const isActive = idx === activeStep;
      tab.setAttribute('aria-selected', String(isActive));
      tab.classList.toggle('is-active', isActive);
    }
    for (const panel of installPanels) {
      const idx = Number(panel.dataset.installPanel);
      panel.hidden = idx !== activeStep;
    }
    if (installNextBtn) {
      installNextBtn.textContent =
        activeStep < 3 ? `Next: Step ${activeStep + 1} of 3 ›` : 'Replay Step 1 ›';
    }
  };

  for (const tab of installTabs) {
    tab.addEventListener('click', () => {
      const idx = Number(tab.dataset.installStep);
      if (idx >= 1 && idx <= 3) renderInstallStep(idx);
    });
  }

  installNextBtn?.addEventListener('click', () => {
    renderInstallStep(activeStep < 3 ? activeStep + 1 : 1);
  });

  renderInstallStep(1);
}
