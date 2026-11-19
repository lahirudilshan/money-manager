# Full QA pass

One feature at a time, every case, fix as found. Status: ✅ done · 🔶 in progress · ⬜ not started.
Baseline coverage (2026-11-14, `vitest --coverage`, src/**/*.ts): **65% lines / 66% branches**.
Weakest: `store/useAppStore.ts` 26%, `backup/logic/googleDrive.ts` 2%, `backupRepo.ts` 0%, `db/repositories/*` 3–60%.

| # | Feature | Status | Notes |
|---|---------|--------|-------|
| 1 | Buddy loans ↔ SMS smart detect | ✅ | See findings 1–3 |
| 2 | Drive sync (merge, deletes) | ✅ | Findings 4, 9. Two-phone edit/add/delete conflicts over the real store |
| 3 | SMS intake & smart detect (parser, classifier, reconciler, queue) | ✅ | Findings 5–8. All 124 device messages replayed: only intended changes. 38-row queue audited |
| 4 | Board: groups → cards → transfers → ticks, period paging | 🔶 | Every selector over device data, 5 months: no NaN/Infinity/throws; balances match bank Avl Bal |
| 5 | Transactions: new / ongoing / split / refunds | ⬜ | |
| 6 | Accounts & ledger (balances, checkpoints, moves) | ⬜ | |
| 7 | Income | ⬜ | |
| 8 | Loans (bank) & Debt category | ⬜ | |
| 9 | Houses | ⬜ | |
| 10 | Budget | ⬜ | |
| 11 | Backup & restore (parts, scopes, Drive upload) | ✅ | Finding 9. Device DB round-trips row-for-row: full, every part, setup scope, onto a fresh install. Drive upload HTTP untested |
| 12 | Clear data / reset plan | ⬜ | |
| 13 | Onboarding & personas | ⬜ | |
| 14 | Fuel & vehicle maintenance, service visits | ⬜ | services 0% covered |
| 15 | Health (people, visits, meds, labs, AI analysis) | ⬜ | repo 9% covered |
| 16 | Trackers & refills | ⬜ | |
| 17 | Documents | ⬜ | |
| 18 | Rates | ⬜ | |
| 19 | Search & Ask | ⬜ | |
| 20 | AI fill | ⬜ | |
| 21 | App lock, PIN, notifications | ⬜ | |
| 22 | Settings, terms, feature tour | ⬜ | |

## Findings

1. **Smart detect never checked buddy loans.** A transfer repaying a loan showed "Needs a category". Fixed: `suggestedRepayment` (exact match on what's still owed); the card offers "paying back X".
2. **"I took it" on money out created a SECOND borrowed loan** instead of settling the first. Fixed: the opposite direction on a transfer is a repayment (`allocateRepayment`, `logDraftAsBuddyRepayment`). Kavindu's duplicate was corrected on the device DB on 2026-11-14.
3. **The loan form kept the previous message's person, amount and date**, and a loan saved from SMS ignored a corrected amount. Fixed.
4. **Every delete came back after Drive sync.** Repositories hard-delete; the merge only understands tombstones, so the Drive copy won. Fixed with a `sync_deletions` log filled by AFTER DELETE triggers (cascades included), exported as tombstones, applied as real deletes. Restore and clear-data do not broadcast their wipes. Test: `src/__tests__/syncDeletes.integration.test.ts`.

5. **Skipped "other account" messages could never come back.** 8 of the user's own ••5891 card payments (~Rs 59k) stayed hidden after the toggle went off. Fixed: `requeueSkippedForeign` runs at launch, on account add/edit and on toggle change. Test: `foreignSkipRequeue.integration.test.ts`.
6. **Parser fixes never reached already-ignored messages.** The same requeue re-reads `ignored` log rows with the current parser.
7. **NWSDB water e-bill ignored.** "Bill Ref … Total Due" sat too far apart for the bill-notice rule, and the waterboard.lk pay link was vetoed as a promo. Fixed in `smsClassifier.ts`.
8. **Dates read out of account numbers** ("10/50/716/088/11" → year 716). `extractDate` now takes the first *plausible* date; NWSDB's billing period end is the reading date. **ATM cash deposits were typed as withdrawals.** Fixed. Test: `waterBill.test.ts`.

9. **No full backup of the device could be restored, and sync could not merge.** `maintenance_overrides` carries a legacy column literally named `group`; restore/merge built INSERTs with bare column names → `near "group": syntax error` (rolled back, nothing lost). Fixed: quoted identifiers. Test: `backupRoundTrip.integration.test.ts` (fails without the fix).
10. **Deleting a house any payment used crashed** ("FOREIGN KEY constraint failed"). schema.ts says `set null`, but the columns were added by ALTER with no ON DELETE → NO ACTION. Fixed in `houseRepo.remove`; a guard test lists every blocking FK. All 35 delete actions run clean over device data, 0 FK violations.
11. **The Manage sheet said deleting a line deletes its history** — it archives it. Copy fixed.

Checked, by design: a reversal whose charge was never logged is not pre-filled; USD drafts show the converted figure.

## Open (found, not yet fixed)

- `outstandingForPerson` counts only money lent, so the person chip says "nothing owed now" for someone the user owes.
