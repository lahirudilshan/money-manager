# Full QA pass

One feature at a time, every case, fix as found. Status: ✅ done · 🔶 in progress · ⬜ not started.
Baseline coverage (2026-11-14, `vitest --coverage`, src/**/*.ts): **65% lines / 66% branches**.
Weakest: `store/useAppStore.ts` 26%, `backup/logic/googleDrive.ts` 2%, `backupRepo.ts` 0%, `db/repositories/*` 3–60%.

| # | Feature | Status | Notes |
|---|---------|--------|-------|
| 1 | Buddy loans ↔ SMS smart detect | ✅ | See findings 1–3, 33 |
| 2 | Drive sync (merge, deletes) | ✅ | Findings 4, 9. Two-phone edit/add/delete conflicts over the real store |
| 3 | SMS intake & smart detect (parser, classifier, reconciler, queue) | ✅ | Findings 5–8. All 124 device messages replayed: only intended changes. 38-row queue audited |
| 4 | Board: groups → cards → transfers → ticks, period paging | ✅ | Findings 22, 26, 29–30. Plan details adds up to the board total; late/early payments by month | Every selector over device data, 5 months: no NaN/Infinity/throws; balances match bank Avl Bal |
| 5 | Transactions: new / ongoing / split / refunds | ✅ | Findings 27, 31–32. Duplicates, split installments |
| 6 | Accounts & ledger (balances, checkpoints, moves) | ✅ | Findings 23, 27–30. Bank check, moves, shortfall |
| 7 | Income | ✅ | Findings 12–13, 22, 25. `userMonth.integration.test.ts`: a real month end to end |
| 8 | Loans (bank) & Debt category | ✅ | Findings 24, 32, 35. Paid count follows the board; split DFCC deductions |
| 9 | Houses | ✅ | Finding 36. Device: no state+entry overlap; 3 houses |
| 10 | Budget | ✅ | Finding 37. Ratios sum to 100%; free = income − planned |
| 11 | Backup & restore (parts, scopes, Drive upload) | ✅ | Finding 9. Device DB round-trips row-for-row: full, every part, setup scope, onto a fresh install. Drive upload HTTP untested |
| 12 | Clear data / reset plan | ✅ | Reset areas derive from the backup table list; `resetPlan.test.ts` |
| 13 | Onboarding & personas | 🔶 | Logic tests pass; screens not walked on device |
| 14 | Fuel & vehicle maintenance, service visits | ✅ | Device: 9 fills, 6 tanks — every km/L matches a hand calculation (avg 10.54) |
| 15 | Health (people, visits, meds, labs, AI analysis) | ✅ | Device: 53 lab results, no duplicates, every high/low flag agrees with its range |
| 16 | Trackers & refills | ✅ | `refills` tests |
| 17 | Documents | 🔶 | Logic tests pass; screens not walked on device |
| 18 | Rates | ✅ | Finding 38 |
| 19 | Search & Ask | 🔶 | Logic tests pass; screens not walked on device |
| 20 | AI fill | 🔶 | Logic tests pass; needs the network |
| 21 | App lock, PIN, notifications | 🔶 | Logic tests pass; Face ID needs the device |
| 22 | Settings, terms, feature tour | ✅ | Tour/terms guard tests; tour has the accounts slide |

## How the money works (the model QA checks against)

Three things, kept separate — the same split YNAB and Goodbudget make between what money is FOR and where it SITS:

1. **The plan** (board): each line says what this month should cost/bring, from/into which account. Fixed once set — it is a target, not a running total.
2. **What happened** (records): payments (SMS-confirmed or typed), income arrivals, money moved between accounts (monthly tick, hand move, or a bank-confirmed pair). An account balance is ONLY its user-set opening/balance + these records. Bank SMS balances never move it; they are a cross-check (finding 28).
3. **Done marks**: a bill paid, income received, an account's funding moved. A payment counts for the month it is FOR (finding 22); an account moves on the day money moved (finding 23).

Real months the model must survive: salary early or late; a special conversion rate; an account overspent with a bill due (shows "short", one move fixes it — finding 30); money from an account not in Dayly; missed SMS (bank check lists where — finding 28).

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

12. **Dashboard income 1.9M for a $2,500 salary** (2026-11-29). The salary's SWIFT credit was filed on "Interest / dividends" (no Salary line exists) and counted on top of the declared Salary; "Bank transfers in" (CEFTS inward, ATM cash deposit) counted as income. Fixed in `selectTotalIncome`: an arrival matching a declared income is absorbed (max of plan and arrival); transfer-in lines are not income.
13. **Payments on the wrong account.** 56 older SMS payments had no account and fell back to their line/category's — a Savings purchase on a Clothing line (category paid from Salary) took Salary LKR to −2,569 (bank: 0.62); 23 fees reached no balance. Fixed: `repairSmsPaymentAccounts` at launch reads the account from each saved SMS (`attributeSmsPayments`).
14. **Own-account move counted twice.** DFCC alerts carry no time, so an NDB→DFCC move was dated 23:59:59 — after NDB's 20:10 balance alert — and taken off again (−119,904 on a 37,404 account). Fixed: a move is dated at the earliest half's minute.
15. **A re-sent, already-confirmed SMS came back for review** with nothing saying it was logged — confirming it doubled the payment. Now a duplicate while its payment still exists; reopens only if dismissed or its record was deleted.
16. **Detection log showed "LKR 1,800" for a dismissed USD 1,800 transfer.** `sms_log` has no currency; the row now shows the message's own currency when the stored figure is its foreign amount.

Tools: `src/__tests__/harness/qaAudit.probe.test.ts` — invariant sweep over a pulled device DB (balances vs bank, direction, duplicates, periods, unattributed money, suspect rules, parser drift). `scripts/pull-device-db.sh` keeps a readable copy for it.

**Bank simulation** (`src/__tests__/bankSimulation.integration.test.ts`, 2026-11-29): a model bank keeps true balances while each seed plays a month in the user's own NDB / NSB / DFCC LKR+USD formats — purchases, ATM + same-minute fee, CEFTS + fee, fee reversals, interest, salary by SWIFT, cash deposits, NDB→DFCC moves (halves in either order, split across batches), re-sent messages. The user confirms every draft. Asserted per seed: every account equals the bank to the cent; NO "per bank" adjustment except a cancelled fee/reversal pair netting to zero; spending = real debits − refunds, never a move; income = interest + salary; nothing left in review. `SIM_SEEDS=1000` for a long run, `SIM_SEED=n SIM_DUMP=file` to trace one.

17. **Same-minute alerts produced cancelling "±25 per bank" lines** (a CEFTS transfer and its fee; two time-less DFCC alerts on one day). The ledger now reads alerts sharing a moment together, against the balance the bank ended the moment on (lowest after debits, highest after credits).
18. **A move whose first half the user had already confirmed counted as spending.** `pruneSmsQueue` now pairs a waiting transfer with one confirmed in the last 7 days: records the move, removes the confirmed half's payment.
19. **The salary by SWIFT was suggested as "Bank transfers in"** — not income, so the month lost its pay. "Inward SWIFT Payment" now reads as earned; an earned credit is never suggested onto a transfers line (history of CEFTS inward transfers was outvoting it).
20. **A re-sent half of a settled move was queued again** and counted beside the move. Messages the app settled itself (own-account moves, reversal pairs) are duplicates on re-send; a "duplicate" log entry no longer overwrites the real outcome (the second re-send slipped through).
21. **A re-sent copy paired at arrival with the other half** while its confirmed original kept its payment. Copies of handled messages no longer take part in arrival-time pairing.

22. **A late or early payment was counted in the wrong month** (2026-11-30). A salary due on the 25th landing on 2 Nov made October read "not received" and November read two salaries; rent due on the 1st paid on 28 Nov counted as November's. Fixed: `paymentMonth` files a payment on a MONTHLY line with its own due day against the nearest still-open month within 12 days of its due date (Simplifi uses ±10 days); a tie goes to the earlier month; otherwise the calendar month. The confirm sheet shows "Counts for" and lets the user keep the calendar month. The category's default day is ignored (it filed a 25th salary as next month's). Tests: `paymentMonth.test.ts`, `paymentMonth.integration.test.ts`.
23. **Account balances followed the budget month, not the day money moved.** Required by 22: the ledger now places an entry (and a dated tick with `eventAt`) in the calendar month of its date.
24. **A loan alert reporting only the covered part logged 0.62 against a 158,346.77 installment.** DFCC overdraws the linked account and texts the covered amount with a negative balance. `installmentFromOverdraft` logs amount + |balance| when it lands on exactly one fixed commitment's plan (±1%).
25. **A USD salary line's plan froze at the rate it was typed at** (750K at 300 vs 820K arriving at 328). Lines can be set in a foreign currency (`foreign_amount_minor`, `foreign_currency`); the home plan is re-estimated at the paid-into bank's TT buying rate on every board/rates refresh. The declared-income twin check now also pairs on the foreign amount (the dashboard briefly counted the salary twice).
26. **Plan details "Still to pay" left out what remained of ongoing budgets** (68,722 on the device) and listed LKR 0 lines as overdue. Now uses `isObligationMet` and the remaining amount, like the board total.

27. **Older SMS payments lost their time** — saved as UTC midnight (05:30 local), so a Keells payment at 11:47 moved the account six hours before the alert that reported it, and statements ordered it wrongly. `repairSmsPaymentTimes` runs at launch: only payments still at exactly UTC/local midnight, only to their own message's moment on the same day.
28. **No way to see WHERE the books and the bank part ways.** `reconcileWithBank` compares recorded movements with the bank's balances window by window (alerts sharing a moment read as one); `explainGaps` names the stored message that accounts for a gap (one, or two — a withdrawal and its fee). The account screen lists the last 90 days' gaps with Review (reopen a dismissed/pending message) or Add (pre-filled new transaction). Device: Online 86 → 44 gaps after 27. Many are payments the bank never texted (NDB sends only the ATM fee alert; its balance shows the withdrawal).

29. **A "money moved" tick invented money**: the planned figure, dated when ticked, always out of the salary account. Ticking now opens `MoveMoneySheet`: the bank's own inward credit to that account this month (or the last week of the previous one) is offered first (`bankInflowsFor`), else the plan; the date; and FROM which account — or "Not in Dayly", which debits nothing. Stored in `account_transfers.from_card_id` (null = legacy, salary account). Tests: `accountLedger.test.ts`, `bankInflow.test.ts`.

30. **An overspent account with a bill due read as "moved ✓".** Nothing said Online could not cover the rent, and there was no way to record a top-up, a rebalance or a USD→LKR conversion at the bank's rate. Added: `moveMoney` / `TransferSheet` (any time, any number of moves, sent and arrived recorded separately across currencies — the difference IS the rate; `account_moves.from_leg/to_leg/note`), `CardView.shortMinor` (still due − balance) shown as "moved · short X" on the dashboard and as a banner with "Move X in" on the account screen, and tap-to-delete on a hand move in the statement. Tests: `accountCover.integration.test.ts`, `accountLedger.test.ts`.

31. **One bank event, sent twice with different text, was logged twice.** NDB re-sent a CEFTS fee a minute later (12:28 / 12:29) with the SAME Avl Bal — two real fees would differ by 25. `isSameBankEvent` (same account, amount, direction, day, identical balance, ≤5 min) makes the second a duplicate at intake; `sameEventDuplicatePayments` removed the saved copy at launch. Of the 4 "duplicate" groups the audit flagged, this was the only real one — the others have different balances (separate payments).
32. **A DFCC loan installment taken in two deductions.** DFCC takes what the linked account holds (0.62, bal −158,346.15 — the rest as an overdraft) and the rest when money arrives (158,346.15, bal 0.85). Both are real deductions (user, 2026-11-30): each is shown at its own amount, both on the loan line, which then holds the full 158,346.77; the balance ends where the bank's does. `installmentFromOverdraft` only finds the loan for the first (its 0.62 matches no plan); a loan alert now trusts lines NAMED as a loan/lease too (`isFixedCommitment`), not only loan-linked ones. An earlier version merged the two and hid the second — `reopenWronglySkippedLoanDeductions` puts it back. Test: `loanInstallment.integration.test.ts`.

33. **Someone the user owed showed "nothing owed now"** in the buddy-loan person chip (`outstandingForPerson` counted only money lent). It now also reports "you owe X" for money borrowed from them.
34. **A USD→LKR conversion between two own accounts was two unrelated messages** (spending on the USD leg, income on the rupee account). `pairCurrencyMoves` pairs a debit and a credit in different currencies, same day, between two OWN accounts, within 2.5% in home currency, unique match only; recorded as one move with both real figures (`account_moves` legs + note "USD → LKR"). Test: `currencyMove.integration.test.ts`.

35. **A loan's "installments paid" never moved.** It was the number typed when the loan was added: DFCC read 8 of 60 in November after August–October were paid on the board, so its remaining balance was three installments too high. Now: typed count + every month the loan's own line was paid since the count was typed (the form back-dates `startDate` by the count, so start + count is that month); the form is seeded with the current count, so saving any edit never double-counts. Device: DFCC 11 of 60, NDB Lease 5 of 60. Test: `loanProgress.integration.test.ts`.

36. **A house could be charged twice for one bill**: the house total added a month's typed figure AND its entries, while the board counts entries INSTEAD of the figure (`billActual`). `houseTotalsByPeriod` now skips a month's figure when entries exist. (No overlap on the device yet.)
37. **A credit card payment counted as living cost** in the dashboard's loan/living/free split ("NTB Credit card" in Debt, not loan-linked). Debt now = loan-linked, or pays a card (`paysCardId`), or named "credit card".
38. **An impossible bank rate was shown**: NSB published TT selling 325.50 below buying 329.00. A selling rate under the buying rate is dropped at parse.

39. **Two launch repairs re-parsed every saved payment on every start** (lost SMS times, re-sent duplicates). Both only fix rows written by older versions — new intake prevents them — so they now run once per install (`sms_payment_repair_v1`).
40. **The bank check covered only the rupee leg**; the USD leg of a dual-currency account (its own bank balances) had none. It now shows under the USD balance too. Money that ARRIVED unrecorded offers "Record" (Move money, pre-filled with amount and time) instead of a new expense/income — it is usually funding from another account.
41. **"Short X for this month"** compared against the board's VIEWED month while always saying "this month"; it now names that month when it is not the current one.

42. **Dates read as UTC midnight** in three more places: the Smart Detect date field (`draftDate`), a buddy-loan repayment and a loan lent from a message. "2026-11-30" became 05:30 in Colombo — the previous day west of Greenwich — and a message from today read before 05:30 looked like the future. Now a local day / the message's own moment.
43. **Plan details' totals lived inside the screen file** and could not be checked. `computePlanInsights` moved to `features/budget/logic/planInsights.ts`; `harness/invariants.probe.test.ts` asserts on every month of a device DB: still-to-pay = board outstanding, ratios sum to 100%, no category paid beyond its total, every account statement chains (open + moves = close; close = next open; last close = balance). Device: 4 months, all hold.
44. **Bare transfers got confident wrong guesses.** "CEFTS Outward Transfer 10,000" (no payee) was offered as "likely Samadhi" from two 11,000s — the user's bare transfers go to nine lines. A payee-less message now counts only an EXACT past amount, and two lines that took the same amount cancel out (no suggestion). Detection agreement over 190 confirmed device payments: 178 (94%); the rest are house filing (done at confirm), the user's own conflicting choices, and the interest-tax rule.
45. **The audit flagged correct data**: refunds stored negative, separate same-day fees, late/early payments by month. `qaAudit` now uses `isSameBankEvent` for duplicates and allows a one-month shift on monthly lines with a due day. Device: zero findings.

46. **Editing a USD income saved USD 2 for USD 2,500.** The Income form seeds the amount grouped ("2,500") and read it back with `parseFloat`, which stops at the comma — re-saving the declared salary would have made it ~LKR 656. Now read with `parseAmount`.

47. **Screen walk on the simulator with the device DB** (2026-11-30, `scratchpad/shot.sh` = `simctl openurl` + screenshot; the dev DB copy is dropped into the sim's Application Support and encrypted on first open). Found and fixed:
    - Search: payments titled "CEFTS Outward…" (now the line, with the bank label after), text cut to one line, out-amounts white with a minus (now red, no minus; in green with +).
    - Dashboard: the LOANS tile (281.2K installments) disagreed with "Loans 39%" (318K incl. the card) — both are now DEBT from one figure. Tool descriptions cut at one line.
    - List: a USD salary 500 under its rate estimate (0.06%) showed red; a foreign line within 2% of its estimate is on plan.
    - Loans: lender names cut off. Settings/any `ListRow`: subtitles cut at one line (now two).
    - Trips: a trip that ended yesterday showed "THIS WEEK" under Past trips; 7–10 days read "1 weeks ago". Now Yesterday / N days ago / Last week.
    - Income: a board income line showed its plan (LKR 0) though 2,128 arrived; a declared USD salary showed its months-old rate with no hint of today's ("· DFCC pays 328.5 today").

48. **A real 30 Nov — salary converted, next month funded early, interest taxed** (device DB of 2026-11-30). Found and fixed:
    - NDB's "Debit Arrangement" (25.83) at the same minute as 258.29 interest is the 10% tax on interest; it drew Rent / Fuel / Donations as guesses. Now named "Tax on interest", explained, and suggested on the interest line (net interest). `interestTaxOf`.
    - One-sided moves had no answer: DFCC "Transfer Credit-MobileBanking" 158,350 (Salary 20% as the only guess), NSB +74,333, USD 1,800 "Transfer Debit" (a conversion whose rupee side the bank never texted). The review screen now asks "Moved between my accounts?" / "Converted to rupees?" and opens Move money pre-filled; the message is resolved as a move, not income or spend.
    - Money sent on the 30th is next month's: Move money asks WHICH MONTH'S MONEY (open months only, next month first near month end — `fundingPeriods`) and records it as that month's funding tick, dated when it moved.
    - A conversion was estimated at the market rate (332.95); now at the paying bank's buying rate (DFCC 328.35).
    - The review amount wrapped onto two lines; now shrinks to fit.

49. **Confidence rules and a "Needs you" notice** (2026-12-01):
    - Almost the same amount into the same account within a month (DFCC 158,347 for November, then 158,350 the same night) is next month's money: the review screen says "Looks like December's money — you moved 158,347 here on 30 Nov for November" and asks. Never ticked unasked (`earlyFunding`, `almostSame`: exact or within 0.2%).
    - A bank-confirmed move ticked a month's funding whenever it was MORE than the plan — a big rebalance marked the wrong month funded. Now only the plan, or rounded up to at most 5% over (`isFundingAmount`); anything else moves the money and leaves the tick to the user.
    - Move money with From "Not in Dayly" saved a funding tick with no source, which the ledger takes out of the salary account. Now recorded as external.
    - Home: NEEDS YOU lists only accounts whose balance differs from the bank's latest SMS (≥ 1 unit), biggest first, with the one thing to do: confirm waiting messages, set the balance once, or see where it differs. Hidden when every account matches.

50. **Balances that match the bank — reconcile, the way YNAB and Monarch do** (2026-12-01):
    - Accounts with no typed balance counted from zero: Salary 1.18M, Savings 309K, Expenses 31.9K off for ever, burying every real gap. Now an account with no balance STARTS from the bank's first alert after recording began (`startedFromBank`, derived — nothing stored; typing a balance replaces it). Later alerts still never move it, so a missed payment shows as a difference instead of being absorbed. On the device DB: Expenses 31,886 → 50 off (two monthly 25 charges the bank never texts).
    - "Always match the bank" per account (Settings key `always_match_bank`): every alert anchors it, what the records miss is booked as "Unrecorded — per bank". Off by default.
    - "Use bank's balance" now books its difference as "Unrecorded — matched to bank", not a neutral "Matched" — the money is named as missing, not hidden.
    - Compared with stable apps: transfers are one record with both sides (FX keeps both amounts = the rate you got); income and funding belong to the month they are FOR; interest is net of tax; reconcile = bank balance vs records with a visible adjustment, never a silent overwrite.

51. **Charges the bank never texts** (2026-12-01): HNB takes LKR 25 a month with no message, so Expenses drifted 25 a month. The same unexplained amount in two or more different months is now one row — "LKR 25.00 every month, no message · Oct, Nov — likely a bank charge" — with "Add all" into the Bank charges line (`repeatingGaps`; money out, ≤ LKR 1,000 only: a repeated 4,000 on Online is a payment, not a fee). On the device DB: Expenses −25 ×2, Online −25 ×4 and −30 ×3.
    - Open on the device DB (user's records, not code): Online has 46 unexplained gaps since 9 Sep, mostly Sep–Oct before everything was being logged; DFCC LKR +418,867 (27 Oct) and +344,537 (30 Nov) are USD→LKR conversions whose rupee side was never recorded.

52. **The missing hub account, and conversions with no rupee message** (2026-12-01):
    - The detection log held the answer to tonight's gaps: DFCC ••7068 (not in Dayly) received the USD salary converted (LKR 594,000 at 330) and sent 158,347 / 158,350 to the loan account, 74,333 to NSB, 294,534 and 10,000 out — every alert skipped as "Not one of your accounts". NEEDS YOU now says "Account ••7068 looks like yours — 2 moves between it and your accounts; 5 of its alerts were skipped" when money leaves an unknown account and the same amount lands in one of the user's the same day, at least twice (`ownLookingAccounts`). One tap opens Add account with the number and bank filled; adding it replays the skipped alerts (`requeueSkippedForeign`), which then pair as moves.
    - A rupee difference on a two-currency account, in the same window as a USD debit the user never recorded (dismissed or waiting), now says "Likely the rupees from the USD 1,800.00 converted on 30 Nov" with Review → "Converted to rupees?" (`GapExplanation.conversion`, latest in-window only).
    - Statement said "No starting balance is set, so Dayly counts from zero" for an account started from the bank's figure; the start line read "Starting balance — the bank'…". Fixed.

Tools for each round: `qaAudit`, `invariants`, `agreement` probes (MM_TEST_DB=copy of scripts/dev-db.sh), `SIM_SEEDS=300` bank simulation (300/300 to the cent).

53. **Numbers audit — every figure cross-checked between screens** (2026-12-06, `harness/numbersAudit.probe.test.ts`, 1,336 checks over 5 months of the device DB). Balances = bank's last SMS on every account with alerts; statements chain; every payment on exactly one statement; own-account moves net to zero; board, category, line, entry list and history chart agree. Four screens disagreed, fixed:
    - **Still to pay**: List said 347.9K, Month screen and Accounts tab 384.6K — List left out the unpaid credit-card payment (36,667). `computePlanInsights` now counts card payments (spend-only over-budget check unchanged), so paid + still to pay = PLANNED.
    - **Home SPENT** paired spending-only `paidMinor` with PLANNED including card payments; now `paidOutMinor`, the List tab's "paid".
    - **Month screen categories** read a bill ticked paid with no figure as 0 spent (two saving-plan ticks, 64,000) while the dashboard counted them; `monthInsights` now counts its plan, as the board and the statement do.
    - **Account › What this funds** listed the Salary account's own 820K salary as something it funds, and would show a yearly bill's whole year each month. Income lines dropped; amounts on a monthly basis.

54. **Numbers audit, round 2 — every remaining screen** (2026-12-06). Added Income tab, Loans tab, List date-range card, category history, Needs You, buddy loans, fuel fills and the widget; ran it on the device DB (1,487 checks) and on all 30 life-simulation month-end DBs, Smart Detect and typed-by-hand (6,655 checks, zero failures). Fixed:
    - **Needs You showed the wrong bank balance for Salary** (28,683.97, real 85,466.97). Salary's number was corrected from …5584 to …7068, but its old …5584 alerts stayed on Salary (a checkpoint is stored once per message). Six same-moment alerts plus two from another account could not be chained, so the check fell back to the wrong one — and "Use bank's balance" saved that wrong figure. Launch now re-homes each stored alert to the account its message names (`balanceCheckpointRepo.rehome`).
    - **Income tab rows did not add up to its total**: December's hero counted the salary as it ARRIVED (820,375), its row still said the plan (750,000). `selectIncomeBreakdown` feeds both.
    - **Widget PLANNED/SPENT/TO PAY** were spending-only while its LEFT included the card payment; now the same paid/planned OUT as Home.
    - Open (records, not code): Salary keeps a manual 28,683.97 balance from that bad tap (30 Nov 23:59:59); December's Online 294,533.59 and Expenses 10,000 ticks are dated 1 Dec though the bank moved the money on 30 Nov (alert dismissed), so Salary's 1 Dec typed balance has to absorb +304,533.59 and Online books −284,533.59. Fuel fill 5 Sep: 11,875 typed vs 11,880 paid.

## Open (found, not yet fixed)

- **Needs the user, not code**: add DFCC …7068 (Dashboard → the unknown-account card offers it from its messages) and set each account's balance once. Then finding 34 pairs the USD conversions and finding 29's "From" picks …7068, and the bank check (28) shows what is really missing.
- Ticks recorded before finding 29 keep the plan figure and the salary account as source. Not rewritten automatically (that would change past balances without the user); the bank check lists the gap they leave, and untick/re-tick fixes the current month.
- A bank-confirmed AUTO-tick (an inward credit matching the plan, no debit half seen) still assumes the salary account as source — inward alerts never name the sender. Left as is: guessing "external" would be wrong for the common case (the salary bank does not alert every debit).

Resolved since last listed: the learned `xfer:7427:250000` rule now files to Salary (re-taught on the device); dismissed outgoing messages are surfaced by the bank check's Review (28).
