import './nativeMocks';
import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';

/** Not in the suite: ATM cash → wallet → gas paid from the wallet, over a COPIED device DB. */
describe.skipIf(!process.env.MM_TEST_DB)('cash wallet probe', () => {
  it('runs', async () => {
    const client = await import('~/db/client');
    client.initialiseDatabase();
    const { useAppStore } = await import('~/store/useAppStore');
    const sel = await import('~/store/selectors');
    const S = () => useAppStore.getState();
    S().refresh();
    S().loadSmsDrafts();
    const bal = () =>
      Object.fromEntries(sel.selectCardViews(S()).map((v) => [v.card.nickname ?? v.card.bankName, v.balanceMinor / 100]));
    const hh = S().cards.find((c) => c.nickname === 'Household (wife)')!;
    const dec = (label: string) => {
      const l = (sel as any).selectAccountLedgers(S()).get(hh.id);
      return (l?.movements ?? [])
        .filter((m: any) => m.date && new Date(m.date).getTime() >= new Date(2026, 11, 2).getTime())
        .map((m: any) => `${label} ${m.kind} ${m.amountMinor / 100} ${m.label} ${m.moveId ?? ""} ${m.date?.toISOString?.()}`);
    };
    const out: any = { before: bal(), hhBefore: dec('before') };
    const atm = S().smsDrafts.find((d) => d.parsed.kind === 'atm');
    out.atm = atm ? { amount: atm.amountMinor / 100, account: atm.parsed.account } : null;
    if (atm) S().moveDraftToWallet(atm.id);
    const wallet = S().cards.find((c) => c.kind === 'wallet')!;
    out.wallet = wallet?.nickname;
    out.afterAtm = bal();
    out.hhAfter = dec('after');
    const other = S().subcategories.find((s) => s.name === 'Other')!;
    S().addTransaction({
      subcategoryId: other.id,
      name: 'Gas cylinder',
      amountMinor: 599500,
      date: new Date(2026, 11, 3, 13),
      cardId: wallet.id,
    } as any);
    out.afterGas = bal();
    out.draftsLeft = S().smsDrafts.filter((d) => d.parsed.kind === 'atm').length;
    const needs = (sel as any).selectNeedsYou ? (sel as any).selectNeedsYou(S()) : null;
    out.needs = needs ? JSON.stringify(needs).slice(0, 3000) : 'n/a';
    // Undo the ATM move: the draft must return and balances revert.
    const { useUndo } = await import('~/shared/lib/undo');
    out.undoOffer = useUndo.getState().offer?.message;
    writeFileSync(process.env.MM_TEST_OUT!, JSON.stringify(out, null, 1));
  });
});
