import { readFileSync } from 'node:fs';
import path from 'node:path';

const script = readFileSync(path.resolve(__dirname, '../../scripts/lib/stack-body.sh'), 'utf8');

// `supabase start` runs a copy of storage-upload that `functions serve` replaces.
// Left running, it can answer the readiness check, and STACK READY comes before
// uploads work.
test("the stack start removes supabase start's edge runtime before it serves storage-upload", () => {
  const lines = script.split('\n');
  const at = (start: string) => lines.findIndex((line) => line.startsWith(start));
  const order = [
    at('run_step "supabase start"'),
    at(`run_step "remove supabase start's edge runtime" 30 docker rm -f "\${EDGE_CONTAINER}"`),
    at('start_daemon functions supabase functions serve storage-upload'),
    at('wait_for "functions serve (storage-upload)"'),
  ];
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  // Set once and used once: a later removal would take down the served copy.
  expect(lines.filter((line) => line.includes('EDGE_CONTAINER='))).toEqual([
    'EDGE_CONTAINER="supabase_edge_runtime_${PROJECT_ID}"',
  ]);
  expect(script.split('${EDGE_CONTAINER}')).toHaveLength(2);
});
