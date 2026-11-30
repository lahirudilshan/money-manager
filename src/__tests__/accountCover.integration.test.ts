import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The real month: funding moved, Online overspent, rent due today with not
 * enough left — the app says so, and one move fixes it.
 */

const rs = (rupees: number) => Math.round(rupees * 100);
let store: typeof import('~/store/useAppStore');
const S = () => store.useAppStore.getState();
const card = (nickname: string) => S().cards.find((c) => c.nickname === nickname)!;
const view = (nickname: string) => store.selectCardViews(S()).find((v) => v.card.nickname === nickname)!;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-01T08:00:00'));
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  S().refresh();
  S().setPeriod('2026-11');
  const createdAt = new Date('2026-11-01T08:00:00');
  S().addCard({ nickname: 'Salary', bankId: 'dfcc', bankName: 'DFCC Bank', isCard: false, accountNumber: '102060635584', last4: '5584', foreignAccountNumber: '102007417427', foreignLast4: '7427', foreignCurrency: 'USD', sortOrder: 0, createdAt } as never);
  S().addCard({ nickname: 'Online', bankId: 'ndb', bankName: 'National Development Bank', isCard: false, accountNumber: '106001916796', last4: '6796', sortOrder: 1, createdAt } as never);
  const living = S().addCategory({ name: 'Living', cardId: card('Online').id, icon: 'albums-outline', dueDay: 1 } as never).id;
  S().addSubcategory({ name: 'Rent', categoryId: living, plannedMinor: rs(35_000), frequency: 'monthly', dueDay: 30 } as never);
  S().setAccountBalance(card('Online').id, rs(2_000));
  S().setAccountBalance(card('Salary').id, rs(0));
  S().setAccountBalance(card('Salary').id, rs(2_500), 'foreign');
});

describe('rent due, account overspent', () => {
  it('says Online is short by what the rent needs beyond its balance', () => {
    expect(view('Online').shortMinor).toBe(rs(33_000));
  });

  it('salary converted at a special rate lands on the rupee leg', () => {
    S().moveMoney({ fromCardId: card('Salary').id, fromLeg: 'foreign', toCardId: card('Salary').id, toLeg: null, sentMinor: rs(2_500), receivedMinor: rs(837_500), at: new Date('2026-11-27T10:00:00'), note: 'Salary converted' });
    expect(view('Salary').balanceMinor).toBe(rs(837_500));
    expect(view('Salary').foreignLeg!.balanceMinor).toBe(0);
  });

  it('one top-up covers it, and both balances follow', () => {
    S().moveMoney({ fromCardId: card('Salary').id, toCardId: card('Online').id, sentMinor: rs(33_000), receivedMinor: rs(33_000), at: new Date('2026-11-30T09:00:00'), note: 'Top-up for rent' });
    expect(view('Online').shortMinor).toBe(0);
    expect(view('Online').balanceMinor).toBe(rs(35_000));
    expect(view('Salary').balanceMinor).toBe(rs(804_500));
  });

  it('a mistaken move can be undone', () => {
    const move = S().history.moves.find((m) => m.note === 'Top-up for rent')!;
    S().removeMove(move.id);
    expect(view('Online').shortMinor).toBe(rs(33_000));
    expect(view('Salary').balanceMinor).toBe(rs(837_500));
  });
});
