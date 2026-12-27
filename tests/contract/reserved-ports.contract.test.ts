import { existsSync, readFileSync } from 'node:fs';

// The stack start carries on when it cannot reserve its ports, and then fails
// only now and then ("address already in use"). So check the kernel's setting.
const FILE = '/proc/sys/net/ipv4/ip_local_reserved_ports';
const throwaway = process.env.CI === 'true' || process.env.CLAUDE_CODE_REMOTE === 'true';
const onThrowawayLinux = throwaway && existsSync(FILE) ? test : test.skip;

onThrowawayLinux('the stack start reserved its ports', () => {
  expect(readFileSync(FILE, 'utf8').trim().split(',')).toContain('54320-54324');
});
