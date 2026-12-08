import { describe, expect, it } from 'vitest';
import { ago, intakeStatus, iosMajor, parseHeartbeat, setupPathFor } from '~/features/sms/logic/smsIntakeHealth';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

describe('setupPathFor', () => {
  it('uses the one-tap link from iOS 27, manual steps on 17–26, Paste SMS before 17', () => {
    expect(setupPathFor(iosMajor('27.2'))).toBe('link');
    expect(setupPathFor(iosMajor('28.0'))).toBe('link');
    expect(setupPathFor(iosMajor('26.4'))).toBe('manual');
    expect(setupPathFor(iosMajor('17.0'))).toBe('manual');
    expect(setupPathFor(iosMajor('16.4'))).toBe('unsupported');
  });

  it('falls back to manual steps when the version is unreadable', () => {
    expect(setupPathFor(iosMajor(undefined))).toBe('manual');
    expect(setupPathFor(iosMajor('x'))).toBe('manual');
  });
});

describe('parseHeartbeat', () => {
  it('reads the native file and ignores junk', () => {
    expect(parseHeartbeat('{"lastRunAt":5,"runs":2}')).toEqual({ lastRunAt: 5, runs: 2, lastKeptAt: undefined, kept: undefined });
    expect(parseHeartbeat('not json')).toBeNull();
    expect(parseHeartbeat('{}')).toBeNull();
    expect(parseHeartbeat(null)).toBeNull();
    expect(parseHeartbeat('{"lastRunAt":"5"}')).toBeNull();
  });
});

describe('intakeStatus', () => {
  it('is idle until the action first runs', () => {
    expect(intakeStatus(null, NOW).tone).toBe('idle');
  });

  it('is ok after a recent run and names the last bank message', () => {
    const s = intakeStatus({ lastRunAt: NOW - 5 * 60_000, lastKeptAt: NOW - 2 * DAY }, NOW);
    expect(s.tone).toBe('ok');
    expect(s.title).toBe('Working, last ran 5 min ago');
    expect(s.detail).toBe('Last bank message: 2 days ago.');
  });

  it('warns after three silent days', () => {
    const s = intakeStatus({ lastRunAt: NOW - 4 * DAY }, NOW);
    expect(s.tone).toBe('warn');
    expect(s.detail).toContain('Run Immediately');
  });
});

describe('ago', () => {
  it('rounds down to the coarsest sensible unit', () => {
    expect(ago(NOW - 10_000, NOW)).toBe('just now');
    expect(ago(NOW - 3 * 3_600_000, NOW)).toBe('3 h ago');
    expect(ago(NOW - DAY, NOW)).toBe('1 day ago');
  });
});
