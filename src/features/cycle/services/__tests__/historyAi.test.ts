import { describe, expect, it, vi } from 'vitest';

const ask = vi.hoisted(() => vi.fn());
vi.mock('~/features/ai/services/aiFill', () => ({ aiAnswerForm: ask }));

describe('pasted period history', () => {
  it('sends the pasted text only, and fills first and last days from it', async () => {
    ask.mockResolvedValue({
      ok: true,
      values: {
        periods: [
          { startsOn: new Date(2026, 7, 3), endsOn: new Date(2026, 7, 7), days: null },
          { startsOn: new Date(2026, 8, 1), endsOn: null, days: 4 },
        ],
      },
    });
    const service = await import('../historyAi');
    const out = await service.readPastPeriodsText('3-7 Aug\n1 Sep, 4 days', '2026-11-22');

    expect(out).toEqual({
      ok: true,
      periods: [
        { startsOn: '2026-08-03', endsOn: '2026-08-07' },
        { startsOn: '2026-09-01', endsOn: '2026-09-04' },
      ],
    });
    expect(ask.mock.calls[0][0].context).toBe('Notes:\n3-7 Aug\n1 Sep, 4 days');
    expect(ask.mock.calls[0][0]).not.toHaveProperty('fileUri');
    expect(Object.keys(service)).toEqual(['readPastPeriodsText']);
  });
});
