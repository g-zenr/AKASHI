// PERF budget evaluation from a k6 summary (Master Plan 20.2).
// A budget that was not measured or failed is FAIL/NOT MEASURED, never PASS.

export function evaluateK6(summary, { requireDurationSec = 0 } = {}) {
  const rows = [];
  const per = summary?.perTag || {};
  const check = (id, tags, p95Budget, p99Budget) => {
    const parts = tags.map((t) => per[t]).filter(Boolean);
    const measured = parts.length > 0 && parts.every((p) => p.count > 0);
    if (!measured) {
      rows.push({ id, verdict: 'NOT MEASURED', detail: `no samples for ${tags.join(',')}` });
      return;
    }
    const p95 = Math.max(...parts.map((p) => p.p95 ?? 0));
    const p99 = Math.max(...parts.map((p) => p.p99 ?? 0));
    const pass = p95 <= p95Budget && (p99Budget === null || p99 <= p99Budget);
    rows.push({
      id, verdict: pass ? 'PASS' : 'FAIL',
      detail: `worst-of-tags p95=${p95}ms (budget ${p95Budget}) p99=${p99}ms (budget ${p99Budget ?? 'n/a'}) tags=${tags.map((t) => `${t}:n=${per[t].count}`).join(' ')}`,
    });
  };
  const listTags = ['PERF01-list-tasks', 'PERF01-list-notes', 'PERF01-list-projects'];
  const detailTags = ['PERF01-detail-task', 'PERF01-detail-note', 'PERF01-detail-project'];
  check('PERF-01-list', listTags, 200, 500);
  check('PERF-01-detail', detailTags, 200, 500);
  check('PERF-02', ['PERF02-create-inbox'], 300, 750);
  check('PERF-03', ['PERF03-dashboard'], 300, null);
  check('PERF-04', ['PERF04-search'], 400, 1000);
  check('PERF-05', ['PERF05-graph'], 500, null);

  if (!summary) {
    rows.push({ id: 'PERF-06', verdict: 'NOT MEASURED', detail: 'no k6 summary' });
  } else {
    const durOk = !requireDurationSec || (summary.wallSeconds ?? 0) >= requireDurationSec;
    const rpsOk = (summary.throughputReqPerSec ?? 0) >= 10;
    const errOk = (summary.failureRate ?? 1) < 0.001;
    const perBudgetsOk = rows.slice(0, 6).every((r) => r.verdict === 'PASS');
    rows.push({
      id: 'PERF-06',
      verdict: durOk && rpsOk && errOk && perBudgetsOk ? 'PASS' : 'FAIL',
      detail: `duration=${summary.wallSeconds}s (require ${requireDurationSec}s) rps=${summary.throughputReqPerSec} (require >=10) failureRate=${summary.failureRate} (require <0.001) per-endpoint budgets ${perBudgetsOk ? 'held' : 'NOT held'}`,
    });
  }
  return rows;
}

export function formatRows(rows) {
  return rows.map((r) => `${r.id}: ${r.verdict} — ${r.detail}`).join('\n');
}
