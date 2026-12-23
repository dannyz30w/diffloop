// Interactive 1-click first-screen loop proof on index.html (external module for strict MV3 CSP compliance).
const btn = document.getElementById('hero-run-rule-btn');
const statusEl = document.getElementById('hero-ticket2-status');
const outputEl = document.getElementById('hero-ticket2-output');
const boxEl = document.getElementById('hero-ticket2-box');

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
      outputEl.textContent = AFTER_OUTPUT;
      boxEl.style.borderColor = '#a7f3d0';
      boxEl.style.background = '#ecfdf5';
      btn.textContent = 'Reset to Before Rule';
    } else {
      statusEl.textContent = 'BEFORE RULE: FAIL (0%)';
      statusEl.className = 'chip chip-fail';
      outputEl.textContent = BEFORE_OUTPUT;
      boxEl.style.borderColor = '#fecdd3';
      boxEl.style.background = '#fff1f2';
      btn.textContent = 'Approve Rule & Run on Ticket #2';
    }
  };

  render();
  btn.addEventListener('click', () => {
    applied = !applied;
    render();
  });
}
