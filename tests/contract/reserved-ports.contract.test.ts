import { existsSync, readFileSync } from 'node:fs';

// The stack start carries on when it cannot reserve its ports, and then fails
// only now and then ("address already in use"). So check the kernel's setting.
const FILE = '/proc/sys/net/ipv4/ip_local_reserved_ports';
const throwaway = process.env.CI === 'true' || process.env.CLAUDE_CODE_REMOTE === 'true';
const onThrowawayLinux = throwaway && existsSync(FILE) ? test : test.skip;

onThrowawayLinux('the stack start reserved its ports', () => {
  // The kernel merges neighbouring ranges, so check each port, not the text.
  const ranges = readFileSync(FILE, 'utf8').trim().split(',').map((r) => r.split('-').map(Number));
  const reserved = (port: number) => ranges.some(([low, high = low]) => port >= low && port <= high);
  expect([54320, 54321, 54322, 54323, 54324].filter((port) => !reserved(port))).toEqual([]);
});
