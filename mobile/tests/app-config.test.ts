import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { palette } from '../../src/shared/design-tokens';

const app = JSON.parse(readFileSync(resolve(__dirname, '../app.json'), 'utf8'));

describe('app.json launch screen', () => {
  const entry = (app.expo.plugins as unknown[]).find(
    (p) => Array.isArray(p) && p[0] === 'expo-splash-screen',
  ) as [string, Record<string, any>] | undefined;

  it('configures expo-splash-screen', () => {
    expect(entry).toBeTruthy();
  });

  it('uses the day and night mobile backgrounds from the shared tokens', () => {
    const cfg = entry![1];
    expect(cfg.backgroundColor).toBe('#f2f2f6');
    expect(cfg.dark.backgroundColor).toBe('#0b0c10');
    expect(cfg.backgroundColor).toBe(palette('day', 'blue', 'mobile').bg);
    expect(cfg.dark.backgroundColor).toBe(palette('night', 'blue', 'mobile').bg);
  });
});
