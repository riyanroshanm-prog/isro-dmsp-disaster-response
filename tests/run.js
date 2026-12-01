import { getTestSummary } from './unit_tests.mjs';

const summary = getTestSummary();
const summaryEl = document.getElementById('summary');
summaryEl.textContent = `Passed ${summary.passed} / ${summary.total} tests (Failed: ${summary.failed})`;
summaryEl.className = summary.failed === 0 ? 'pass' : 'fail';
window.__TEST_SUMMARY__ = summary;

const listEl = document.getElementById('list');
for (const item of summary.results) {
  const li = document.createElement('li');
  li.className = item.passed ? 'pass' : 'fail';
  li.textContent = `${item.passed ? '[PASS]' : '[FAIL]'} ${item.name}${item.error ? ` — ${item.error}` : ''}`;
  listEl.appendChild(li);
}
