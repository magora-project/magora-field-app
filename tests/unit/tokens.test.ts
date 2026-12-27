import fs from 'fs';
import path from 'path';

import { load } from 'js-yaml';

import { colors } from '../../src/theme/tokens';

const root = path.resolve(__dirname, '..', '..');

test('tokens match DESIGN.md', () => {
  const text = fs.readFileSync(path.join(root, 'design/DESIGN.md'), 'utf8').replace(/\r\n/g, '\n');
  const matter = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const front = load(matter![1]) as { color: Record<string, Record<'light' | 'dark', string>> };

  const roles = Object.keys(front.color).sort();
  expect(roles.length).toBeGreaterThan(0);
  for (const mode of ['light', 'dark'] as const) {
    // Same roles both ways, so a role removed from DESIGN.md fails too.
    expect(Object.keys(colors[mode]).sort()).toEqual(roles);
    for (const role of roles) {
      expect([mode, role, colors[mode][role as keyof typeof colors.light]]).toEqual([mode, role, front.color[role][mode]]);
    }
  }
  expect(colors.light.background).toBe('#F3EFE4');
  expect(colors.light.primary).toBe('#494E3A');
});
