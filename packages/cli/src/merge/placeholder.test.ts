import { describe, expect, it, vi } from 'vite-plus/test';
import { DRIVER_UNAVAILABLE, mergeDriverPlaceholder } from './index.ts';

describe('merge driver placeholder', () => {
  it('refuses with exit 1 so git keeps the conflict', () => {
    const lines: string[] = [];
    expect(mergeDriverPlaceholder((text) => lines.push(text))).toBe(1);
    expect(lines).toEqual([DRIVER_UNAVAILABLE]);
  });

  it('is wired to the process by driverMain', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const before = process.exitCode;
    await import('./driverMain.ts');
    expect(process.exitCode).toBe(1);
    expect(err).toHaveBeenCalledWith(DRIVER_UNAVAILABLE);
    err.mockRestore();
    process.exitCode = before;
  });
});
