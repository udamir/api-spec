import { describe, expect, it, vi } from 'vite-plus/test';
import {
  AspecError,
  CrashpointError,
  EXIT_CODES,
  configureCrashpoints,
  crashpoint,
  crashpointsFromEnv,
  isAspecError,
  resolveSetting,
} from '../../src/util/index.ts';

describe('AspecError', () => {
  it('carries the condition, its exit code and the finding seed', () => {
    const cause = new Error('low level');
    const error = new AspecError(
      'missing',
      { rule: 'RT-002', template: 'object-missing', actual: 'HEAD~9' },
      { cause },
    );
    expect(error.exitCode).toBe(3);
    expect(error.condition).toBe('missing');
    expect(error.seed.actual).toBe('HEAD~9');
    expect(error.message).toBe('RT-002 object-missing');
    expect(error.cause).toBe(cause);
    expect(error.name).toBe('AspecError');
    expect(isAspecError(error)).toBe(true);
    expect(isAspecError(new Error('x'))).toBe(false);
  });

  it('maps every condition to its exit code', () => {
    expect(EXIT_CODES).toEqual({
      cancelled: 130,
      internal: 4,
      config: 2,
      missing: 3,
      incomplete: 6,
      conflicts: 7,
      findings: 1,
      normalization: 5,
      success: 0,
    });
  });
});

describe('crashpoints', () => {
  it('parse the environment', () => {
    expect(crashpointsFromEnv({})).toBeUndefined();
    expect(crashpointsFromEnv({ ASPEC_CRASHPOINT: ' , ' })).toBeUndefined();
    expect(crashpointsFromEnv({ ASPEC_CRASHPOINT: 'a, b' })).toEqual({ names: new Set(['a', 'b']), mode: 'kill' });
    expect(crashpointsFromEnv({ ASPEC_CRASHPOINT: 'a', ASPEC_CRASHPOINT_MODE: 'throw' })?.mode).toBe('throw');
    expect(crashpointsFromEnv({ ASPEC_CRASHPOINT: 'a', ASPEC_CRASHPOINT_MODE: 'bogus' })?.mode).toBe('kill');
  });

  it('do nothing when disabled or not named', () => {
    configureCrashpoints(undefined);
    expect(() => crashpoint('x')).not.toThrow();
    configureCrashpoints({ names: new Set(['y']), mode: 'throw' });
    expect(() => crashpoint('x')).not.toThrow();
    configureCrashpoints(undefined);
  });

  it('throw a CrashpointError in throw mode', () => {
    configureCrashpoints({ names: new Set(['commit']), mode: 'throw' });
    try {
      crashpoint('commit');
      expect.unreachable();
    } catch (error) {
      expect(error instanceof CrashpointError && error.point).toBe('commit');
    } finally {
      configureCrashpoints(undefined);
    }
  });

  it('kill the process in kill mode', () => {
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true);
    configureCrashpoints({ names: new Set(['commit']), mode: 'kill' });
    crashpoint('commit');
    expect(kill).toHaveBeenCalledWith(process.pid, 'SIGKILL');
    kill.mockRestore();
    configureCrashpoints(undefined);
  });

  it('announce and block in pause mode', () => {
    configureCrashpoints({ names: new Set(['p']), mode: 'pause', pauseMs: 1 });
    expect(() => crashpoint('p')).not.toThrow();
    configureCrashpoints({ names: new Set(['p']), mode: 'pause' });
    const wait = vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
    crashpoint('p');
    expect(wait).toHaveBeenCalledWith(expect.any(Int32Array), 0, 0, 60_000);
    wait.mockRestore();
    configureCrashpoints(undefined);
  });
});

describe('resolveSetting', () => {
  it('prefers flag over manifest over default', () => {
    expect(resolveSetting({ flag: 'a', manifest: 'b', fallback: 'c' })).toEqual({ value: 'a', source: 'flag' });
    expect(resolveSetting({ manifest: 'b', fallback: 'c' })).toEqual({ value: 'b', source: 'manifest' });
    expect(resolveSetting({ flag: undefined, fallback: 'c' })).toEqual({ value: 'c', source: 'default' });
  });
});
