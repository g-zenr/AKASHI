// k6 mixed workload for PERF-01..06 / PERF-10 (Master Plan 20.2/20.4).
// One request per iteration chosen by weighted rotation, with think time,
// so per-endpoint latency tags map 1:1 to budgets:
//   list/detail -> PERF-01, create -> PERF-02, dashboard -> PERF-03,
//   search -> PERF-04, graph -> PERF-05, whole run -> PERF-06/10.
// Env: BASE_URL TOKEN WS_ID TASK_ID NOTE_ID PROJECT_ID GRAPH_ROOT
//      VUS DURATION THINK_MS (avg think ms, jittered) MODE
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const BASE = (__ENV.BASE_URL || 'http://host.docker.internal:18081').replace(/\/$/, '');
const TOKEN = __ENV.TOKEN || '';
const WS = __ENV.WS_ID || '';
const TASK_ID = __ENV.TASK_ID || '';
const NOTE_ID = __ENV.NOTE_ID || '';
const PROJECT_ID = __ENV.PROJECT_ID || '';
const GRAPH_ROOT = __ENV.GRAPH_ROOT || PROJECT_ID;
const VUS = Number(__ENV.VUS || 20);
const DURATION = __ENV.DURATION || '2m';
const THINK_MS = Number(__ENV.THINK_MS || 1000);
const MODE = __ENV.MODE || 'mixed';

const unexpected = new Counter('unexpected_errors');
const rateLimited = new Counter('rate_limited');

export const options = {
  vus: VUS,
  duration: DURATION,
  summaryTrendStats: ['avg', 'min', 'med', 'p(50)', 'p(95)', 'p(99)', 'max'],
  thresholds: {
    http_req_failed: ['rate<0.01'],
  },
};

function headers() {
  return { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };
}

// Weighted rotation: reads dominate, writes ~1/12, dashboard/search/graph
// each ~1/12 so every budget gets thousands of samples in long runs.
const PLAN = [
  'list-tasks', 'list-tasks', 'list-notes', 'detail-task', 'list-projects',
  'detail-note', 'list-tasks', 'dashboard', 'search', 'list-notes',
  'graph', 'create-task', 'list-tasks', 'search', 'detail-project', 'dashboard',
];

function doOne(name, vu, iter) {
  const wsBase = `${BASE}/api/v1/workspaces/${WS}`;
  let res;
  let tag = name;
  switch (name) {
    case 'list-tasks':
      res = http.get(`${wsBase}/tasks?limit=50`, { headers: headers(), tags: { perf: 'PERF01-list-tasks' } });
      break;
    case 'list-notes':
      res = http.get(`${wsBase}/notes?limit=50`, { headers: headers(), tags: { perf: 'PERF01-list-notes' } });
      break;
    case 'list-projects':
      res = http.get(`${wsBase}/projects?limit=50`, { headers: headers(), tags: { perf: 'PERF01-list-projects' } });
      break;
    case 'detail-task':
      res = http.get(`${wsBase}/tasks/${TASK_ID}`, { headers: headers(), tags: { perf: 'PERF01-detail-task' } });
      break;
    case 'detail-note':
      res = http.get(`${wsBase}/notes/${NOTE_ID}`, { headers: headers(), tags: { perf: 'PERF01-detail-note' } });
      break;
    case 'detail-project':
      res = http.get(`${wsBase}/projects/${PROJECT_ID}`, { headers: headers(), tags: { perf: 'PERF01-detail-project' } });
      break;
    case 'create-task': {
      const body = JSON.stringify({ title: `perf capture ${vu}-${iter}-${Date.now()}` });
      res = http.post(`${wsBase}/inbox`, body, {
        headers: { ...headers(), 'Idempotency-Key': `k6-${vu}-${iter}-${Math.random()}` },
        tags: { perf: 'PERF02-create-inbox' },
      });
      break;
    }
    case 'dashboard':
      res = http.get(`${wsBase}/dashboard`, { headers: headers(), tags: { perf: 'PERF03-dashboard' } });
      break;
    case 'search':
      res = http.get(`${wsBase}/search?q=atlas%20harbor&limit=50`, { headers: headers(), tags: { perf: 'PERF04-search' } });
      break;
    case 'graph':
      res = http.get(`${wsBase}/graph?root=${GRAPH_ROOT}&depth=2`, { headers: headers(), tags: { perf: 'PERF05-graph' } });
      break;
    default:
      res = http.get(`${wsBase}/tasks?limit=50`, { headers: headers(), tags: { perf: 'PERF01-list-tasks' } });
  }
  const ok = check(res, {
    [`${tag} status<400`]: (r) => r.status < 400,
  });
  if (res.status === 429) rateLimited.add(1);
  if (!ok && res.status !== 429) unexpected.add(1);
  if (res.status === 401) unexpected.add(1);
  return res;
}

export default function () {
  const name = PLAN[(__VU + __ITER) % PLAN.length];
  doOne(name, __VU, __ITER);
  if (THINK_MS > 0) {
    // Jittered think time ~ THINK_MS average keeps 20 VUs near 20 req/s.
    sleep((THINK_MS / 1000) * (0.5 + Math.random()));
  }
  void MODE;
}
