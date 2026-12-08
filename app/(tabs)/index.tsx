import { NeedsYou } from '~/features/accounts/components/NeedsYou';
import { requestNotificationPermission } from '~/shared/lib/notifications';
import { OfferRow } from '~/features/offers/components/OfferParts';
import { isLive, sortOffers } from '~/features/offers/logic/offers';
import { Ionicons } from '@expo/vector-icons';
import { alertMoment } from '~/features/accounts/logic/balanceCheckpoints';
import { MoveMoneySheet } from '~/features/accounts/components/MoveMoneySheet';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useLocalSearchParams, useRouter, useScrollToTop } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BankLogo } from '~/features/accounts/components/BankLogo';
import { SmartDetectBadge } from '~/features/sms/components/SmartDetectBadge';
import { SmsDraftCard } from '~/features/sms/components/SmsDraftCard';
import { LearningSmsCard } from '~/features/sms/components/LearningSmsCard';
import { BillNoticeSheet, BillReminderRow, billIcon } from '~/features/bills/components/BillReminders';
import { dueLabel, type OpenNotice } from '~/features/bills/logic/billNotices';
import { amountChoices } from '~/features/sms/logic/userTeach';
import { draftCanCreateLine } from '~/features/sms/logic/hintCatalog';
import { moneyInAccount } from '~/features/sms/logic/moneyIn';
import { subcategoryRepo } from '~/db/repositories/board';
import { UnknownAccountSheet } from '~/features/sms/components/UnknownAccountSheet';
import { AccountFormSheet } from '~/features/accounts/components/AccountFormSheet';
import { suggestedRepayment } from '~/features/buddyloans/logic/fromDraft';
import { UpgradeSheet } from '~/features/onboarding/components/UpgradeSheet';
import { ArrangeList, ArrangeToggle } from '~/shared/components/ArrangeList';
import { useTabBarClearance } from '~/shared/components/TabBar';
import {
  Divider,
  Glyph,
  Empty,
  GradientButton,
  GradientCard,
  Label,
  Row,
  Stat,
  Surface,
  Text,
} from '~/shared/components/ui';
import { formatMoney, sumAsShown, toMajor } from '~/shared/lib/money';
import { formatPeriod, periodKey, periodToDate, planHealth, shiftPeriod } from '~/features/budget/logic/planning';
import { MonthPickerSheet } from '~/shared/components/period/PeriodPicker';
import { canUse } from '~/features/budget/logic/plans';
import { AddOnsSheet } from '~/features/addons/components/AddOnsSheet';
import { AddOnGrid } from '~/features/addons/components/AddOnGrid';
import { MonthGlanceCard } from '~/features/budget/components/MonthGlanceCard';
import { enabledMiniApps, parseEnabled } from '~/shared/lib/miniApps';
import { HEALTH_VISUALS, shadeHex } from '~/shared/theme';
import type { Refill as RefillLike, TrackerReminder } from '~/features/refills/logic/refills';
import { refillRepo } from '~/db/repositories/trackers';
import { SearchBar } from '~/features/search/components/SearchBar';
import { accountLabel, guessBankId, resolveBrand } from '~/shared/data/banks';
import { defaultWallet } from '~/features/accounts/logic/wallets';

import {
  selectAccountTransfers,
  selectMonthlyConversion,
  selectMonthInsights,
  selectCardViews,
  selectBoardTotals,
  selectCategoryViews,
  selectRatios,
  selectReminders,
  selectSourceCardId,
  selectBuddyReminders,
  selectTrackerReminders,
  type BuddyReminderView,
  selectTotalIncome,
  selectUnknownAccounts,
  type UnknownAccount,
  useAppStore,
  useAppSelector,
  selectOpenBillNotices,
  selectBudgetFit,
  type ReminderView,
} from '../../src/store/useAppStore';
import { offerUndo } from '~/shared/lib/undo';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { useSalaryRate } from '~/features/rates/logic/useSalaryRate';
import { usdNeededFor } from '~/features/rates/logic/bankRates';

/** How many detected messages show before "Show N more". */
const DRAFT_PREVIEW = 3;

/** Thickness of the gradient edge grouping the Smart Detect section. */
const DETECT_BORDER = 1.5;

/**
 * How far the section's background wash is shaded toward white (or black in
 * dark mode). High enough that the fill barely separates from the canvas —
 * anything stronger turns the group into a coloured panel and the white cards
 * inside it stop reading as raised.
 */
const DETECT_WASH_LIGHT = 0.94;
const DETECT_WASH_DARK = -0.86;

/**
 * The dashboard: what needs doing, and where the money has to go.
 *
 * Ordered by urgency rather than structure — reminders first (the app exists
 * because the user forgets whether a payment went out), then the per-account
 * transfer list that answers "how much do I move to each bank", then the
 * month's overall shape. The full category tree lives on the List tab.
 */
/** At this many add-ons YOUR TOOLS turns from rows into the icon grid. */
const GRID_FROM = 3;

export default function DashboardScreen() {
  /*
   * Open bill reminders live INSIDE "Coming up" — there is no separate
   * section. A reminder for a bill already in the list takes over that row
   * (the biller's amount and due date beat the plan's); one with no bill, or
   * for a bill not otherwise due, gets a row of its own.
   */
  const openBillNotices = useAppSelector(selectOpenBillNotices);
  const noticeByLine = useMemo(
    () => new Map(openBillNotices.filter((o) => o.lineId).map((o) => [o.lineId!, o])),
    [openBillNotices],
  );
  const [openNoticeId, setOpenNoticeId] = useState<string | null>(null);
  const openNotice = openBillNotices.find((o) => o.notice.id === openNoticeId) ?? null;
  const { colors, mode, radius, space } = useTheme();
  const tabClearance = useTabBarClearance();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  /*
   * `?focus=detect` — "Review in Smart Detect" on an account: open on the
   * Smart Detect section. `req` makes a second tap scroll again.
   */
  const { focus, req } = useLocalSearchParams<{ focus?: string; req?: string }>();
  const scrollRef = useRef<ScrollView>(null);
  const [monthPicker, setMonthPicker] = useState(false);
  // Tapping Home again while on Home scrolls back to the top.
  useScrollToTop(scrollRef);
  const [detectY, setDetectY] = useState<number | null>(null);
  useEffect(() => {
    if (focus !== 'detect' || detectY == null) return;
    const timer = setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, detectY - 12), animated: true }), 250);
    return () => clearTimeout(timer);
  }, [focus, req, detectY]);

  const state = useAppStore();
  const views = useMemo(() => selectCategoryViews(state), [state]);
  const totals = useMemo(() => selectBoardTotals(state), [state]);
  const ratios = useMemo(() => selectRatios(state), [state]);
  const income = useMemo(() => selectTotalIncome(state), [state]);
  const accounts = useMemo(() => selectAccountTransfers(state), [state]);
  const month = useMemo(() => selectMonthInsights(state), [state]);
  // Reads the DB per running budget, so only when the lines or their entries change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fits = useMemo(() => selectBudgetFit(state), [state.period, state.subcategories, state.history]);
  /*
   * Nothing to move when every planned account IS the one the pay lands in —
   * a one-account user was told "LKR 49,500 · click to move" with nowhere to
   * move it to.
   */
  const nothingToMove = useMemo(() => {
    const source = selectSourceCardId(state);
    const planned = accounts.filter((a) => !a.empty);
    return source != null && planned.length > 0 && planned.every((a) => a.card.id === source);
  }, [accounts, state]);
  /*
   * What each account is SHORT of what is still due from it this month — the
   * overspent account with rent due today. "Moved" alone said all was well.
   */
  const shortByCard = useMemo(
    () => new Map(selectCardViews(state).map((v) => [v.card.id, v.shortMinor])),
    [state],
  );
  const reminders = useMemo(() => selectReminders(state), [state]);
  const unknownAccounts = useMemo(() => selectUnknownAccounts(state), [state]);
  const liveOffers = useMemo(() => sortOffers(state.offers.filter((o) => isLive(o))), [state.offers]);
  const offersForYou = liveOffers.filter((o) => o.forYou);
  const liveOfferCount = liveOffers.length;
  const miniApps = useMemo(
    () => enabledMiniApps(state.miniApps, state.miniAppsOrder),
    [state.miniApps, state.miniAppsOrder],
  );
  /** Whether the YOUR TOOLS grid is in its wiggling, drag-to-arrange mode. */
  const [arrangingTools, setArrangingTools] = useState(false);
  /** Which add-ons are on, for the picker's switches. */
  const enabledAddOns = useMemo(() => parseEnabled(state.miniApps), [state.miniApps]);
  const [addOnsOpen, setAddOnsOpen] = useState(false);

  /** Whether the current plan includes Smart Detect. */
  const smartDetect = canUse(state.plan, 'smartDetect');
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const detectWash = mode === 'dark' ? DETECT_WASH_DARK : DETECT_WASH_LIGHT;

  // How this month grades, and the gradient/word/icon that says so.
  const health = planHealth({
    incomeMinor: income,
    freePct: ratios.freePct,
    disposableMinor: ratios.disposableMinor,
  });
  const healthVisual = HEALTH_VISUALS[health];
  const smsDrafts = state.smsDrafts;
  /** Messages that arrived but are still being learned — shown so they are never just missing. */
  const smsLearning = state.smsLearning;
  // Archived lines included: a retired line must not be offered back.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const allLines = useMemo(() => subcategoryRepo.allIncludingArchived(), [state.subcategories]);
  // ATM cash goes to the cash wallet — every user has one (see ensureCashWallet).
  const homeWallet = defaultWallet(state.cards);
  const atmWallet = (draft: (typeof smsDrafts)[number]) =>
    homeWallet && draft.parsed.kind === 'atm' && draft.parsed.direction !== 'credit' ? homeWallet : null;
  const [showAllDrafts, setShowAllDrafts] = useState(false);
  /** The unknown account whose messages are open in a sheet. */
  const [unknownSheet, setUnknownSheet] = useState<UnknownAccount | null>(null);
  /*
   * "Add it" from the unknown-account sheet: the add form opens right here,
   * pre-filled, once that sheet has gone — not on the Accounts tab.
   */
  const pendingAdd = React.useRef<{ accountNumber?: string; bankId?: string } | null>(null);
  const [addForm, setAddForm] = useState<{ accountNumber?: string; bankId?: string } | null>(null);
  /** The account whose "money moved" is being recorded — see MoveMoneySheet. */
  const [moving, setMoving] = useState<{ cardId: string; plannedMinor: number; currency: string } | null>(null);

  /*
   * Check for new messages every time this screen comes into view.
   *
   * Smart Detect is the reason the app exists, and until now nothing ran when
   * the dashboard was merely NAVIGATED to: the drain fired at launch, on a
   * folder-watch event, and on return to the foreground. Coming back from the
   * List tab — or from confirming a draft — is none of those, so a message that
   * landed in between sat unimported while the user looked straight at the
   * section that should have shown it.
   *
   * `useFocusEffect` rather than `useEffect`, because a tab screen stays mounted
   * when you leave it; a mount effect runs once per app run and never again.
   *
   * Safe to run on every focus: the sync is a stat and a short read of a file
   * that is usually empty, `drainSmsInbox` guards against re-entry, and the
   * store only re-renders when something actually changed.
   */
  const syncSmsNow = state.syncSmsNow;
  useFocusEffect(
    useCallback(() => {
      syncSmsNow();
    }, [syncSmsNow]),
  );

  const overdue = reminders.filter((r) => r.urgency === 'overdue');
  const dueSoon = reminders.filter((r) => r.urgency === 'due_soon');
  /*
   * "Upcoming" bills belong in a section called COMING UP.
   *
   * The list used to hold only overdue + due-within-7-days, which meant that on
   * any day more than a week before the month's bills fall due, a board full of
   * unpaid rent and utilities rendered as a green "Nothing due right now". That
   * is the most reassuring possible way to be wrong — the user is told they are
   * clear at exactly the moment they should be planning.
   *
   * It becomes more wrong, not less, now that reminders resolve to the NEXT
   * occurrence rather than the browsed month: a bill paid up for this month
   * correctly points at next month, which is always more than 7 days out.
   *
   * Ordering carries the urgency instead: late first, then due soon, then
   * simply next. `selectReminders` already sorts by days-until, so within each
   * band the soonest leads.
   */
  const upcoming = reminders.filter((r) => r.urgency === 'upcoming');

  /*
   * Buddy loans due back, merged into the same section as the bills.
   *
   * A friend's promise to return money on the 15th is exactly as much a
   * deadline as the electricity bill, and putting it in a section of its own
   * would mean checking two places to answer one question. `selectBuddyReminders`
   * returns nothing when the add-on is switched off, so this costs the majority
   * who never enable it a single empty array.
   */
  const buddyReminders = useMemo(() => selectBuddyReminders(state), [state]);

  /*
   * Tracked items running out, in the same list as the bills and loans.
   *
   * A gas cylinder with four days left is a deadline like any other, and the
   * whole point of measuring how long one lasts is to be told BEFORE it runs
   * out rather than after. `selectTrackerReminders` returns nothing when the
   * add-on is off, and nothing for an item still running on the user's own
   * estimate — see its note on why a guess is not news.
   */
  const trackerRemindersList = useMemo(() => {
    /*
     * Refills are read HERE, not inside the selector.
     *
     * `selectors.ts` is imported by pure node tests that stub the repositories;
     * reaching for `expo-sqlite` from inside it drags React Native's Flow entry
     * point into that graph and vitest cannot parse it. The screen already owns
     * a database, so the lookup belongs on this side of the boundary.
     *
     * Skipped entirely when there are no tracked items, so the majority who
     * never enable the add-on never touch the table.
     */
    if (state.trackedItems.length === 0) return [];

    const byItem = new Map<string, RefillLike[]>();
    for (const row of refillRepo.all()) {
      const bucket = byItem.get(row.itemId) ?? [];
      bucket.push({ id: row.id, filledOn: row.filledOn, priceMinor: row.priceMinor });
      byItem.set(row.itemId, bucket);
    }
    return selectTrackerReminders(state, byItem);
  }, [state]);

  /*
   * One list, ranked by urgency across BOTH kinds.
   *
   * Interleaved rather than appended: a loan nine days late belongs above a
   * bill due next week, and grouping by type would bury it. The rows still look
   * different (a person's initial, not a category glyph), so which is which
   * stays obvious without needing them separated.
   */
  const billEntries = [...overdue, ...dueSoon, ...upcoming].map((r) => {
    const notice = noticeByLine.get(r.subcategory.id) ?? null;
    return {
      kind: 'bill' as const,
      r,
      notice,
      days: notice?.daysLeft ?? r.daysUntil,
      amount: notice ? notice.notice.amountMinor : r.amountMinor,
    };
  });
  const billLineIds = new Set(billEntries.map((e) => e.r.subcategory.id));
  const allActionable = [
    ...billEntries,
    // A reminder with no due date is news now, so it sorts as "today".
    ...openBillNotices
      .filter((o) => !o.lineId || !billLineIds.has(o.lineId))
      .map((r) => ({ kind: 'notice' as const, r, days: r.daysLeft ?? 0, amount: r.notice.amountMinor })),
    ...buddyReminders.map((r) => ({ kind: 'buddy' as const, r, days: r.daysUntil, amount: 0 })),
    ...trackerRemindersList.map((r) => ({ kind: 'tracker' as const, r, days: r.daysUntil, amount: 0 })),
  ].sort((a, b) => a.days - b.days);

  const actionable = allActionable.slice(0, 5);

  /*
   * What the list does NOT show.
   *
   * Five rows is the right length for a dashboard section, but the cut was
   * silent: on a board where the month's bills all fall between the 25th and
   * the 30th, the sixth onwards simply did not exist, and the section looked
   * like the whole picture while being a third of it. A count and a sum make
   * the remainder visible without lengthening the list.
   */
  const hiddenCount = allActionable.length - actionable.length;
  const hiddenMinor = allActionable
    .slice(actionable.length)
    .reduce((sum, entry) => sum + entry.amount, 0);

  const lateCount =
    overdue.length +
    allActionable.filter((e) => e.kind === 'notice' && e.days < 0).length +
    buddyReminders.filter((r) => r.urgency === 'overdue').length +
    trackerRemindersList.filter((r) => r.status === 'overdue').length;

  /*
   * Summed in the HOME currency, deliberately.
   *
   * `toTransferMinor` is each account's figure in the currency that account
   * holds, which is right for its own row and wrong to add up: a USD account's
   * dollars would be summed with the others' rupees into a number that is not
   * money in any unit. `toTransferHomeMinor` is the same amount before
   * conversion, which is what a cross-account total needs.
   */
  /** What is still unmoved across accounts — for the caption, not the figure. */
  const stillToTransfer = sumAsShown(accounts.map((a) => a.toTransferHomeMinor));

  /*
   * The same total in DOLLARS, for anyone paid in them.
   *
   * The rupee figure says what has to land in the accounts; it does not say
   * what to actually DO, because the money being moved is dollars sitting in a
   * salary account. Converting at the salary bank's own rate — not mid-market,
   * which nobody is paid at — turns the total into the number the user types
   * into their transfer.
   *
   * Renders nothing at all when there is no foreign income or no cached rate,
   * so a purely local plan never sees a currency it does not use.
   */
  const salaryRate = useSalaryRate({
    cards: state.cards,
    incomes: state.incomes,
    homeCurrency: state.currency,
    rates: state.bankRates,
  });
  /*
   * The header is the month's FIXED conversion figure: every expense line's
   * plan, on any account or card. It is what to convert from the salary each
   * month, so it never counts down as accounts are ticked — the caption
   * carries progress, the rows carry what is left per account.
   */
  const headerToMove = useMemo(() => selectMonthlyConversion(state), [state]);
  const usdToConvert = salaryRate.rate?.ttBuying && headerToMove > 0
    ? usdNeededFor(headerToMove, salaryRate.rate.ttBuying)
    : null;
  const paidCount = totals.categoryCount > 0 ? totals.settledCategoryCount : 0;

  /**
   * Segment widths for the "where the income goes" bar, as percentages of the
   * bar itself.
   *
   * The raw ratios can exceed 100% together (an overspent month) or be negative
   * (`freePct` when the plan costs more than the income). Both are meaningful
   * numbers to *show*, but neither can be a segment width, so they are clamped
   * here and the overspend is communicated by colour and the legend instead.
   */
  const barLoanPct = Math.max(0, Math.min(100, ratios.loanPct));
  // Living takes whatever room is left, so the two never overflow the bar.
  const barLivingPct = Math.max(0, Math.min(100 - barLoanPct, ratios.livingPct));
  const barFreePct = Math.max(0, Math.min(100 - barLoanPct - barLivingPct, ratios.freePct));

  const greeting = (() => {
    const h = new Date().getHours();
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  })();

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      {/* Fixed header — greeting + month switcher stay put while content scrolls. */}
      <View
        style={{
          paddingTop: insets.top + space.md,
          paddingHorizontal: space.lg,
          paddingBottom: space.sm,
          backgroundColor: colors.canvas,
          borderBottomWidth: 1,
          borderBottomColor: colors.hairline,
        }}
      >
        <Row justify="space-between" align="center">
          <View style={{ gap: 1 }}>
            <Text variant="caption" tone="muted">
              {greeting}
            </Text>
            <Text variant="title">Dashboard</Text>
          </View>
          <Row
            gap={2}
            style={{
              backgroundColor: colors.surface,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: colors.hairline,
              padding: 3,
            }}
          >
            <PeriodStep
              icon="chevron-back"
              label="Previous month"
              onPress={() => state.setPeriod(shiftPeriod(state.period, -1))}
            />
            {/* Tap the month to jump to any month and year — the same Month & year picker as Activity. */}
            <Pressable
              onPress={() => setMonthPicker(true)}
              accessibilityRole="button"
              accessibilityLabel={`${formatPeriod(state.period)}. Choose month`}
              style={({ pressed }) => ({
                minWidth: 108,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <Text variant="bodyStrong" numberOfLines={1}>
                {formatPeriod(state.period)}
              </Text>
            </Pressable>
            <PeriodStep
              icon="chevron-forward"
              label="Next month"
              onPress={() => state.setPeriod(shiftPeriod(state.period, 1))}
            />
          </Row>
        </Row>
      </View>
      {monthPicker ? (
        <MonthPickerSheet
          year={periodToDate(state.period).getFullYear()}
          month={periodToDate(state.period).getMonth()}
          onClose={() => setMonthPicker(false)}
          onPick={(y, m) => {
            setMonthPicker(false);
            state.setPeriod(periodKey(new Date(y, m, 1)));
          }}
        />
      ) : null}

      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingTop: space.md,
          paddingBottom: tabClearance,
          paddingHorizontal: space.lg,
          gap: space.lg,
        }}
        showsVerticalScrollIndicator={false}
      >
      {/* Headline: the month's whole shape — income in, money out, what's left.
          The gradient itself grades the month, so the card reads as a verdict at
          a glance rather than always looking celebratory. */}
      <Pressable
        onPress={() => router.push('/month')}
        accessibilityRole="button"
        accessibilityHint="Opens the month in detail"
        style={({ pressed }) => ({ opacity: pressed ? 0.92 : 1 })}
      >
      <GradientCard gradient={healthVisual.gradient}>
        <View style={{ gap: space.lg }}>
          <View style={{ gap: 2 }}>
            {/* One label in both directions — this is simply income minus
                expenses, and the sign on the figure says which way it went. */}
            <Row justify="space-between" align="center">
              {/* Income minus the month's plan — NOT money held. Labelled
                  "Balance" it read as an account balance beside the real ones
                  on the Accounts screen; this says what it is. */}
              <Label color="rgba(255,255,255,0.75)">LEFT AFTER PLAN</Label>
              {/* Health is never colour alone: the word and icon carry it too,
                  so it survives greyscale and colour-vision differences. */}
              <Row gap={4}>
                <Ionicons name={healthVisual.icon as never} size={13} color="rgba(255,255,255,0.9)" />
                <Text variant="caption" color="rgba(255,255,255,0.9)" style={{ fontWeight: '800' }}>
                  {healthVisual.label}
                </Text>
              </Row>
            </Row>
            <Text variant="hero" color="#FFFFFF">
              {formatMoney(ratios.disposableMinor)}
            </Text>
          </View>

          {/* Four headline figures: money in, planned out, actually spent, debt.
              Currency prefix is dropped here (it's LKR throughout) so all four
              compact values fit without truncating. */}
          <Row gap={6} justify="space-between">
            <HeroStat label="INCOME" value={formatMoney(income, { compact: true, showCurrency: false })} />
            {/* Planned OUT — card payments included, as LEFT and DEBT count them —
                so INCOME − PLANNED is the LEFT AFTER PLAN figure above. */}
            <HeroStat label="PLANNED" value={formatMoney(totals.plannedOutMinor, { compact: true, showCurrency: false })} />
            {/* Paid OUT, card payments included — the pair of PLANNED beside it,
                and the same "paid" figure the List tab shows. */}
            <HeroStat label="SPENT" value={formatMoney(totals.paidOutMinor, { compact: true, showCurrency: false })} />
            {/* This month's loan cost, not the lifetime balance: all four
                figures are monthly, so they are actually comparable.

                This figure is INSIDE the one beside it — loan installments are
                ordinary plan lines carrying a `loanId`, so 281.2K of the real
                board's 710.3K planned is this tile. A longer label ("OF WHICH
                LOANS") said so and cost more than it was worth: these labels
                shrink to fit, so the long one rendered visibly smaller than
                its three neighbours and made the row look broken. The
                containment is explained under the bar below instead, where
                there is room for a sentence. */}
            {/* The same debt figure the bar below splits by (loans + card payments),
                so the tile and "Debt N%" can never disagree. */}
            <HeroStat label="DEBT" value={formatMoney(ratios.loanMinor, { compact: true, showCurrency: false })} />
          </Row>

          {/* Where the income goes. Widths are an explicit share of the *bar*,
              not `flex` of the raw percentages: flex is proportional, so an
              overspent month (loans + living > 100%) would silently renormalise
              and look exactly like a balanced one. Clamping instead fills the
              bar completely and lets the "over budget" note carry the news. */}
          <View style={{ gap: space.sm }}>
            <View
              style={{
                flexDirection: 'row',
                height: 8,
                borderRadius: 999,
                overflow: 'hidden',
                gap: 2,
                backgroundColor: 'rgba(255,255,255,0.22)',
              }}
            >
              {barLoanPct > 0 ? (
                <View style={{ width: `${barLoanPct}%`, backgroundColor: '#FFFFFF' }} />
              ) : null}
              {barLivingPct > 0 ? (
                <View
                  style={{ width: `${barLivingPct}%`, backgroundColor: 'rgba(255,255,255,0.65)' }}
                />
              ) : null}
              {barFreePct > 0 ? (
                <View
                  style={{ width: `${barFreePct}%`, backgroundColor: 'rgba(255,255,255,0.3)' }}
                />
              ) : null}
            </View>
            <Row gap={space.lg}>
              <LegendDot shade={1} label={`Debt ${ratios.loanPct.toFixed(0)}%`} />
              <LegendDot shade={0.65} label={`Living ${ratios.livingPct.toFixed(0)}%`} />
              {/* The remainder after loans and living. Labelled "Balance" in
                  both directions — a negative one is still the balance, just
                  an overspent one, and the signed figure carries that. */}
              <LegendDot
                shade={0.4}
                label={`Left ${ratios.freePct > 0 ? '+' : ''}${ratios.freePct.toFixed(0)}%`}
              />
            </Row>
          </View>
        </View>
      </GradientCard>
      </Pressable>

      {/* Quick actions — unique shortcuts NOT reachable from the bottom tabs. */}
      <Row gap={space.sm}>
        {/*
          Add-ons, where "Transaction" used to be.

          Adding a transaction by hand already has a permanent home — the + in
          the tab bar — so this tile was a second door to the same room. The
          add-on catalogue had no door at all: it lived several screens deep in
          Settings, which is where features go to be undiscovered.
        */}
        <QuickAction
          icon="grid-outline"
          label="Add-ons"
          onPress={() => setAddOnsOpen(true)}
        />
        <QuickAction
          icon="chatbox-ellipses-outline"
          label="Paste SMS"
          onPress={() => router.push('/sms/new')}
        />
        <QuickAction
          icon="flash-outline"
          label="Auto-detect"
          onPress={() => router.push('/settings/sms-automation')}
        />
        {/*
          Rates, where "Category" used to be. Creating a category is rare and
          still has doors (the empty state, the plan screens); checking today's
          bank USD rates is a frequent look-up that lived deep in Settings.
        */}
        <QuickAction
          icon="trending-up-outline"
          label="Rates"
          onPress={() => router.push('/settings/rates')}
        />
      </Row>

      {/* Search everything — opens its own screen; see app/search.tsx. */}
      <SearchBar />

      {/* Accounts that do not match the bank — hidden when all agree. */}
      <NeedsYou />

      {/*
        Add-on features the user has switched on — see core/miniApps.ts.

        Renders nothing at all when none are enabled, so the dashboard is
        byte-for-byte what it was for anyone who never opens that section.
      */}
      {miniApps.length > 0 ? (
        <View style={{ gap: space.sm }}>
          {/* "YOUR TOOLS", not "ADD-ONS" — the tile above is now called
              Add-ons and opens the catalogue, so repeating the word here made
              one heading look like a label for the other. These are the ones
              already switched on. */}
          <Row justify="space-between" align="center">
            <Label>YOUR TOOLS</Label>
            {/* Arranging is entered by holding a tool; Done is the only way
                out, like the iPhone home screen. Each drop is already saved. */}
            <ArrangeToggle
              arranging={arrangingTools}
              count={miniApps.length}
              onDone={() => setArrangingTools(false)}
            />
          </Row>
          {/* One or two add-ons: the original rows with their descriptions —
              there is room, and the description says what each one is for.
              Three or more: a compact icon grid, since a row each with its
              description pushed the board below the fold. */}
          {miniApps.length < GRID_FROM && arrangingTools ? (
            <ArrangeList
              items={miniApps}
              onReorder={state.setMiniAppsOrder}
              row={(app) => ({ leading: <Glyph icon={app.icon} color={app.color} size={36} />, title: app.name })}
            />
          ) : miniApps.length < GRID_FROM ? (
            <Surface padded={false}>
              {miniApps.map((app, index) => (
                <View key={app.id}>
                  {index > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
                  <Pressable
                    onPress={() => router.push(app.route as never)}
                    onLongPress={miniApps.length > 1 ? () => setArrangingTools(true) : undefined}
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${app.name}`}
                    accessibilityHint={miniApps.length > 1 ? 'Hold to rearrange' : undefined}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: space.md,
                      paddingHorizontal: space.lg,
                      paddingVertical: space.md,
                      opacity: pressed ? 0.7 : 1,
                    })}
                  >
                    <Glyph icon={app.icon} color={app.color} />
                    <View style={{ flex: 1 }}>
                      <Text variant="bodyStrong" tone="secondary">{app.name}</Text>
                      <Text variant="caption" tone="muted" numberOfLines={3}>
                        {app.description}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={15} color={colors.inkMuted} />
                  </Pressable>
                </View>
              ))}
            </Surface>
          ) : (
            <Surface padded={false} style={{ paddingVertical: space.xs, paddingHorizontal: space.xs }}>
              <AddOnGrid
                apps={miniApps}
                editing={arrangingTools}
                onEditingChange={setArrangingTools}
                onOpen={(app) => router.push(app.route as never)}
                onReorder={state.setMiniAppsOrder}
              />
            </Surface>
          )}
          {arrangingTools && miniApps.length >= GRID_FROM ? (
            <Text variant="caption" tone="muted" style={{ textAlign: 'center' }}>
              Drag to rearrange — saved and backed up with your data
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* Drafts parsed from incoming SMS, awaiting Yes/Edit/No. Surfaced high
          because they are the one thing the user must act on before the board
          reflects reality. */}
      {smsDrafts.length > 0 || smsLearning.length > 0 || unknownAccounts.length > 0 ? (
        /*
         * A gradient edge around the whole section — label and rows together —
         * so everything Smart Detect produced reads as one group rather than
         * loose cards that happen to sit under a badge.
         *
         * React Native has no gradient border, so the gradient is the outer
         * layer and the inner view covers all but that edge. The inner radius
         * drops by the border width to keep the two rounded rectangles
         * concentric at the corners.
         */
        <LinearGradient
          colors={[colors.gradientStart, colors.gradientEnd]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{ borderRadius: 20, padding: DETECT_BORDER }}
          onLayout={(e) => setDetectY(e.nativeEvent.layout.y)}
        >
        {/* A wash of the same two brand stops, shaded almost to the background
            so the group reads as tinted rather than as a coloured panel — the
            white cards inside still have to be the thing that stands out.

            Shaded here rather than with the shared `washFor`, which is tuned
            for tinted tiles that carry an icon and needs more colour than a
            backdrop sitting behind white cards. */}
        <LinearGradient
          colors={[
            shadeHex(colors.gradientStart, detectWash),
            shadeHex(colors.gradientEnd, detectWash),
          ]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{
            gap: space.sm,
            padding: space.md,
            borderRadius: 20 - DETECT_BORDER,
          }}
        >
          <Row justify="space-between" align="center">
            <View style={{ gap: 4 }}>
              <SmartDetectBadge size="sm" showLock={!smartDetect} />
              <Text variant="caption" tone="muted">
                Read from your SMS — confirm to add
              </Text>
            </View>
            {/* Bare text, no pill: the section's own tinted background already
                sets this apart, and a second tint inside it read as a control. */}
            <Row gap={4}>
              <Ionicons name="chatbox-ellipses" size={12} color={colors.accent} />
              <Text variant="caption" color={colors.accent}>
                {smsDrafts.length > 0
                  ? `${smsDrafts.length} to review`
                  : smsLearning.length > 0
                    ? `${smsLearning.length} reading`
                    : `${unknownAccounts.length} to link`}
              </Text>
            </Row>
          </Row>

          {/* Accounts the bank keeps texting about that are not in the app.
              Moves through them can't be recognised until they are added. */}
          {unknownAccounts.slice(0, 2).map((account) => {
            const tail = account.tail.replace('…', '');
            const title = account.bill?.card
              ? `${account.count} payment${account.count === 1 ? '' : 's'} to card ••${tail}`
              : account.bill
                ? `${account.bill.biller ?? 'Bill'} account ••${tail}`
                : `${account.count} message${account.count === 1 ? '' : 's'} from ••${tail}`;
            const subtitle = account.bill
              ? 'Link it to its bill so payments tick it off by themselves.'
              : 'Not one of your accounts yet. Add it so transfers to it are recognised.';
            return (
              <View
                key={account.tail}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  borderRadius: radius.md,
                  backgroundColor: colors.surface,
                  borderWidth: 1,
                  borderColor: colors.hairline,
                }}
              >
                <Pressable
                  onPress={() => setUnknownSheet(account)}
                  accessibilityRole="button"
                  accessibilityLabel={`${title}. ${subtitle} See the messages.`}
                  style={({ pressed }) => ({
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: space.sm,
                    padding: space.md,
                    paddingRight: 0,
                    opacity: pressed ? 0.85 : 1,
                  })}
                >
                  <Ionicons
                    name={account.bill ? 'link-outline' : 'add-circle-outline'}
                    size={20}
                    color={colors.accent}
                  />
                  <View style={{ flex: 1 }}>
                    <Text variant="small" style={{ fontWeight: '700' }}>
                      {title}
                    </Text>
                    <Text variant="caption" tone="muted">
                      {subtitle}
                    </Text>
                  </View>
                  <Text variant="caption" color={colors.accent}>
                    See
                  </Text>
                  <Ionicons name="chevron-forward" size={14} color={colors.accent} />
                </Pressable>
                {/* Hide without opening — "not mine, not a bill". */}
                <Pressable
                  onPress={() =>
                    Alert.alert(`Hide ••${tail}?`, 'Its messages stay where they are. This row just stops asking.', [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Hide', style: 'destructive', onPress: () => state.ignoreUnknownAccount(account.tail) },
                    ])
                  }
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Hide account ending ${tail}`}
                  style={({ pressed }) => ({ padding: space.md, opacity: pressed ? 0.6 : 1 })}
                >
                  <Ionicons name="close" size={18} color={colors.inkMuted} />
                </Pressable>
              </View>
            );
          })}

          {smsLearning.map((item) => (
            <LearningSmsCard
              key={item.fingerprint}
              item={item}
              onRetry={() => state.retryLearningSms(item.fingerprint)}
              onTeach={(answer) => {
                const amount = amountChoices(item.raw).find((a) => a.index === answer.amountIndex);
                const result = state.teachLearningSms(item.fingerprint, answer);
                if (result === 'manual' && answer.what === 'moved') {
                  // Could not learn the layout: add it by hand, already filled in.
                  router.push({
                    pathname: '/transaction/new',
                    params: {
                      ...(amount ? { amount: String(amount.amountMinor) } : {}),
                      ...(answer.date ? { date: String(new Date(`${answer.date.iso}T12:00:00`).getTime()) } : {}),
                      direction: answer.direction === 'debit' ? 'out' : 'in',
                    },
                  });
                }
              }}
              onDismiss={() =>
                Alert.alert('Not a transaction?', 'Smart Detect stops trying to read this message.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Dismiss', style: 'destructive', onPress: () => state.dismissLearningSms(item.fingerprint) },
                ])
              }
            />
          ))}

          {/*
            Collapsed past a few rows. A backlog of twenty detected messages
            pushed the whole board below the fold; the newest few are what the
            user acts on first, and the rest are one tap away.
          */}
          {(showAllDrafts ? smsDrafts : smsDrafts.slice(0, DRAFT_PREVIEW)).map((draft) => {
            /*
             * No category found? Before calling it "Needs a category", check
             * whether this exact amount settles an open buddy loan — the
             * friend who covered dinner being paid back.
             */
            const repayment =
              enabledAddOns.has('buddyloans') &&
              !draft.subcategoryId &&
              !draft.hint
                ? suggestedRepayment(
                    draft.parsed.kind,
                    draft.amountMinor,
                    state.buddyLoans,
                    state.buddyRepayments,
                  )
                : null;
            return (
            <SmsDraftCard
              key={draft.id}
              draft={draft}
              cards={state.cards}
              repayment={repayment}
              onRepay={() => {
                if (!smartDetect) {
                  setUpgradeOpen(true);
                  return;
                }
                if (
                  !repayment ||
                  !state.logDraftAsBuddyRepayment(draft.id, {
                    personName: repayment.personName,
                    amountMinor: draft.amountMinor,
                    // The message's own local moment, not UTC midnight of its day.
                    paidOn: alertMoment(draft.parsed.date, draft.parsed.time) ?? new Date(),
                    note: draft.parsed.raw ?? null,
                  })
                ) {
                  router.push(`/sms/${draft.id}`);
                }
              }}
              cashWalletName={atmWallet(draft) ? accountLabel(atmWallet(draft)!).primary : undefined}
              canCreateLine={draftCanCreateLine(draft, allLines)}
              moneyIntoName={(() => {
                if (draft.subcategoryId || draftCanCreateLine(draft, allLines)) return undefined;
                const into = moneyInAccount(draft, state.cards);
                return into ? accountLabel(into.account).primary : undefined;
              })()}
              matchedBillName={
                draft.subcategoryId
                    ? state.subcategories.find((s) => s.id === draft.subcategoryId)?.name
                    : undefined
              }
              // Both actions are gated: "Log it" and "Wrong category" are the
              // two ways a draft becomes a real entry, so a free plan can see
              // what was detected but not act on it.
              onOpen={() =>
                smartDetect ? router.push(`/sms/${draft.id}`) : setUpgradeOpen(true)
              }
              /*
               * With a bill chosen, log against it. With only a HINT — "Looks
               * like Groceries", no line behind it yet — create or reuse the
               * line that hint points at, then log. `createLineForDraft`
               * prefers an existing line and only builds one when the board
               * genuinely has nowhere to put it.
               *
               * Without this branch the button was live but did nothing, since
               * `confirmDraft` bails with no subcategoryId.
               */
              onConfirm={() => {
                if (!smartDetect) {
                  setUpgradeOpen(true);
                  return;
                }
                // ATM cash with a wallet set up: a move into the wallet, not spending.
                const wallet = atmWallet(draft);
                if (wallet) {
                  state.moveDraftToWallet(draft.id, wallet.id);
                  return;
                }
                if (draft.subcategoryId) {
                  state.confirmDraft(draft.id);
                  return;
                }
                // A transfer in with no line to go on (the user retired
                // "Bank transfers in"): it is still money in to their account.
                if (!draftCanCreateLine(draft, allLines) && state.logDraftAsMoneyIn(draft.id)) return;
                // Null means the hint has no catalog home, so nothing was
                // created or logged. Send the user to the picker rather than
                // letting the tap appear to do nothing.
                if (state.createLineForDraft(draft.id) === null) {
                  router.push(`/sms/${draft.id}`);
                }
              }}
              /*
               * Dismissing is NOT gated on the plan, unlike the two actions
               * above. Those write to the board, which is the paid capability;
               * clearing a detection the user does not want writes nothing, and
               * making someone upgrade to dismiss a card would be hostile.
               */
              onDismiss={() =>
                Alert.alert(
                  'Delete this detection?',
                  'It will be removed without being logged.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Delete',
                      style: 'destructive',
                      onPress: () => state.dismissDraft(draft.id),
                    },
                  ],
                )
              }
            />
            );
          })}
          {smsDrafts.length > DRAFT_PREVIEW ? (
            <Pressable
              onPress={() => setShowAllDrafts((value) => !value)}
              accessibilityRole="button"
              accessibilityState={{ expanded: showAllDrafts }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                paddingVertical: space.sm,
                borderRadius: radius.md,
                backgroundColor: pressed ? colors.surfaceSunken : colors.surface,
                borderWidth: 1,
                borderColor: colors.hairline,
              })}
            >
              <Ionicons
                name={showAllDrafts ? 'chevron-up' : 'chevron-down'}
                size={16}
                color={colors.accent}
              />
              <Text variant="small" color={colors.accent} style={{ fontWeight: '700' }}>
                {showAllDrafts
                  ? 'Show fewer'
                  : `Show ${smsDrafts.length - DRAFT_PREVIEW} more`}
              </Text>
            </Pressable>
          ) : null}
        </LinearGradient>
        </LinearGradient>
      ) : null}

      {/* Offers for you — promos from a bank the user banks with or a shop
          they pay, read from their messages. Only the ones that apply; the
          rest wait on the Offers screen. */}
      {offersForYou.length > 0 ? (
        <View style={{ gap: space.sm }}>
          <Row justify="space-between" align="center">
            <Label>OFFERS FOR YOU</Label>
            <Pressable onPress={() => router.push('/offers')} hitSlop={8} accessibilityRole="button">
              <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
                {`See all ${liveOfferCount}`}
              </Text>
            </Pressable>
          </Row>
          {offersForYou.slice(0, 2).map((offer) => (
            <OfferRow
              key={offer.id}
              offer={offer}
              onPress={() => router.push('/offers')}
              onToggleRemind={() => {
                const on = !offer.savedAt;
                void (on ? requestNotificationPermission() : Promise.resolve(true)).then(() =>
                  state.saveOffer(offer.id, on),
                );
              }}
            />
          ))}
        </View>
      ) : null}

      {views.length === 0 ? (
        <Empty
          icon="albums-outline"
          title="No plan yet"
          message="Create a category, add its lines, and assign the account each is funded from."
          actionLabel="Create a category"
          onAction={() => router.push('/category/new')}
        />
      ) : null}

      {/* Coming up — the reason the app exists.

          Titled "COMING UP" rather than "NEEDS ATTENTION": the section is
          mostly bills that are simply next, and framing every one of them as a
          problem makes a normal month read as a pile of trouble. Anything
          genuinely late still says so, in the overdue chip and on its own row. */}
      {actionable.length > 0 ? (
        <View style={{ gap: space.sm }}>
          <Row justify="space-between" align="center">
            <Label>COMING UP</Label>
            {lateCount > 0 ? (
              <View
                style={{
                  paddingHorizontal: space.sm,
                  paddingVertical: 3,
                  borderRadius: 999,
                  backgroundColor: colors.dangerSoft,
                }}
              >
                {/* "late", not "overdue" — the same word the rows now use, so
                    the chip and the list are plainly about one thing. */}
                <Text variant="caption" color={colors.danger} style={{ fontWeight: '800' }}>
                  {lateCount} late
                </Text>
              </View>
            ) : null}
          </Row>

          <Surface padded={false} style={{ paddingVertical: space.xs }}>
            {actionable.map((entry, index) => (
              <View
                key={
                  entry.kind === 'bill'
                    ? entry.r.subcategory.id
                    : entry.kind === 'notice'
                      ? `notice:${entry.r.notice.id}`
                      : entry.kind === 'buddy'
                      ? entry.r.loan.id
                      : entry.r.itemId
                }
              >
                {index > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
                {entry.kind === 'bill' ? (
                  <ReminderRow
                    reminder={entry.r}
                    notice={entry.notice}
                    onPress={() => router.push(`/subcategory/${entry.r.subcategory.id}`)}
                  />
                ) : entry.kind === 'notice' ? (
                  <BillReminderRow item={entry.r} onPress={() => setOpenNoticeId(entry.r.notice.id)} />
                ) : entry.kind === 'buddy' ? (
                  <BuddyReminderRow
                    reminder={entry.r}
                    onPress={() => router.push(`/mini/buddyloans/detail?id=${entry.r.loan.id}`)}
                  />
                ) : (
                  <TrackerReminderRow
                    reminder={entry.r}
                    onPress={() => router.push(`/mini/trackers/detail?id=${entry.r.itemId}`)}
                  />
                )}
              </View>
            ))}

            {/* The tail the list could not fit, so five rows never pass for
                the whole month. Tapping opens the full plan. */}
            {hiddenCount > 0 ? (
              <Pressable
                onPress={() => router.push('/(tabs)/list')}
                accessibilityRole="button"
                accessibilityLabel={`${hiddenCount} more due, open the plan`}
                style={({ pressed }) => ({
                  paddingHorizontal: space.md,
                  paddingVertical: space.sm,
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                <Row justify="space-between" align="center">
                  <Text variant="caption" tone="muted">
                    +{hiddenCount} more due
                    {hiddenMinor > 0
                      ? ` · ${formatMoney(hiddenMinor, { compact: true })}`
                      : ''}
                  </Text>
                  <Ionicons name="chevron-forward" size={14} color={colors.inkMuted} />
                </Row>
              </Pressable>
            ) : null}
          </Surface>
        </View>
      ) : views.length > 0 ? (
        <Surface style={{ backgroundColor: colors.completedSoft, borderColor: colors.completed }}>
          <Row>
            <Ionicons name="checkmark-done-circle" size={30} color={colors.completed} />
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong" color={colors.completed}>
                Nothing due right now
              </Text>
              <Text variant="caption" tone="muted">
                {paidCount}/{totals.categoryCount} categories fully settled this month
              </Text>
            </View>
          </Row>
        </Surface>
      ) : null}

      {/*
        Per-account transfers — "how much do I move where".

        A once-a-month sweep after the salary lands: read the amount, open the
        banking app, move it, mark it. One row per account with an explicit
        button, because the action deserves a label — a bare checkbox does not
        say what ticking it MEANS, and this one writes through to every category
        the account funds.
      */}
      {accounts.length > 0 && !nothingToMove ? (
        <View style={{ gap: space.sm }}>
          <Row justify="space-between" align="center">
            <Label>MONEY TO MOVE</Label>
            {/*
              The rupee total, and beside it what that costs in dollars.

              Two units for one figure rather than two figures: the rupees are
              what the bills need, the dollars are what the user actually sends
              from their salary account, and putting them on one line keeps
              them read as the same amount rather than as separate demands. The
              dollar half is muted and parenthesised for that reason — it is a
              restatement, not a second total.

              Hidden entirely once everything is moved, since "all moved" has
              no amount left to restate.
            */}
            <Row gap={6} align="center">
              {/*
                Amber while money is still to move, green once it has been —
                the `pending` -> `completed` half of the status progression,
                matching how every other unsettled figure on the board reads.
              */}
              {/*
                Always the figure, never the words.

                "All moved" replaced the total the moment the last account was
                ticked, which threw away the one number this header exists to
                state. Completion is carried by COLOUR — green once nothing is
                outstanding — so the amount can stay put and still say the month
                is done.
              */}
              <Text
                variant="figure"
                color={stillToTransfer > 0 ? colors.pending : colors.completed}
              >
                {formatMoney(headerToMove)}
              </Text>
              {usdToConvert !== null ? (
                /*
                  Blue against the rupee figure's amber — two CURRENCIES, told
                  apart by colour.

                  Not a state distinction: both halves are the same money in
                  the same state. The hues separate the units, so the eye can
                  pick out the dollar figure (the one actually retyped into a
                  transfer) without reading the symbols. Same size and weight
                  as the rupees, since neither is a footnote to the other.

                  Whole dollars — see `usdNeededFor`.
                */
                <Text variant="figure" color={colors.transferred}>
                  {/*
                    The SALARY currency's code, not a hardcoded "$".

                    A GBP-paid salary showed its figure with a dollar sign — the
                    amount was right and the unit was a lie. A code rather than
                    a symbol because the app already labels money that way
                    everywhere else, and not every currency has a glyph people
                    read unambiguously.
                  */}
                  ({salaryRate.currency ?? 'USD'}{' '}
                  {toMajor(usdToConvert).toLocaleString(undefined, {
                    maximumFractionDigits: 0,
                  })})
                </Text>
              ) : null}
            </Row>
          </Row>

          {/* The figure is fixed; progress lives here. Nothing once all is
              moved — the green figure already says the month is done. */}
          {stillToTransfer > 0 ? (
            <Text variant="caption" tone="muted">
              {`Every month · ${formatMoney(stillToTransfer, { compact: true })} still to move`}
            </Text>
          ) : null}

          {/* One surface, hairline-divided: with three or four accounts this
              is a list to work down, and a card each turned it into a scroll. */}
          <Surface padded={false}>
            {accounts.map((account, index) => {
              const brand = resolveBrand({
                bankId: account.card.bankId,
                bankName: account.card.bankName,
              });
              // Moved: there WAS money to move and it has been. Empty: there
              // never was any, so there is nothing to tick.
              const done = account.toTransferMinor === 0 && !account.empty;
              const short = done ? (shortByCard.get(account.card.id) ?? 0) : 0;
              const label = accountLabel(account.card);

              return (
                <View key={account.card.id}>
                  {index > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
                  <Row
                    gap={space.md}
                    style={{
                      paddingHorizontal: space.lg,
                      paddingVertical: space.md,
                      // An account with nothing planned against it is shown but
                      // dimmed — present, so the list is a complete picture of
                      // the user's accounts, without inviting a tap that would
                      // move nothing.
                      opacity: account.empty ? 0.45 : 1,
                    }}
                  >
                    {/* Identity and amount — tapping opens the account detail. */}
                    <Pressable
                      onPress={() => router.push(`/account/${account.card.id}`)}
                      // Still openable when empty: the detail screen is exactly
                      // where the user goes to find out WHY nothing is planned
                      // against this account, so disabling it would close the
                      // only route to the answer. It is the transfer tick that
                      // is disabled below, since that is the action with
                      // nothing to act on.
                      accessibilityRole="button"
                      accessibilityLabel={`${label.primary} details`}
                      style={({ pressed }) => ({
                        flex: 1,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: space.md,
                        opacity: pressed ? 0.7 : 1,
                      })}
                    >
                      <BankLogo brand={brand} size={34} />
                      {/* `minWidth: 0` lets the column shrink beside the
                          figure. The name WRAPS rather than truncates, so
                          "Household (wife)" stays readable; the categories
                          keep to ONE line and end in an ellipsis, so a long
                          list never makes this row taller than the others. */}
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text variant="bodyStrong" tone={done ? 'muted' : 'ink'}>
                          {label.primary}
                        </Text>
                        <Text variant="caption" tone="muted" numberOfLines={1}>
                          {/* What the account is FOR — the categories it funds
                              are the reason a given sum goes there. */}
                          {account.categoryNames.join(' · ') || 'No categories'}
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        {/* Full figure, not compact: this is the number the user
                            types into their banking app, and "4.1K" is not a
                            number you can transfer. */}
                        <Text
                          variant="figure"
                          color={done ? colors.completed : colors.ink}
                          numberOfLines={1}
                        >
                          {/*
                            In the account's OWN currency.

                            Bills are planned in the home currency, but this
                            figure names an amount to put INTO this account, so
                            a USD account has to state dollars — the selector
                            converts, and this renders the unit it converted to.
                            Without both halves the row showed a rupee figure
                            captioned as if it were dollars.
                          */}
                          {account.empty
                            ? formatMoney(0, { currency: account.currency })
                            : done
                              ? formatMoney(account.recordedMinor ?? account.plannedMinor, {
                                  currency: account.currency,
                                })
                              : formatMoney(account.toTransferMinor, {
                                  currency: account.currency,
                                })}
                        </Text>
                        {/* Two lines on each side — figure + caption, name +
                            categories — so every row is the same compact
                            height. A shortfall takes the caption's place
                            ("short" already implies it was moved). */}
                        {short > 0 && !account.needsRate ? (
                          <Text variant="caption" color={colors.danger} numberOfLines={1}>
                            short {formatMoney(short, { currency: account.currency, compact: true })}
                          </Text>
                        ) : (
                        <Text
                          variant="caption"
                          tone={account.needsRate ? 'secondary' : 'muted'}
                          color={account.needsRate ? colors.pending : undefined}
                        >
                          {/*
                            `needsRate` wins over every other caption: the
                            figure beside it is in the WRONG unit (the app
                            stores a rate for USD only), and saying "click to
                            move" over a number that is 300x off is worse than
                            saying nothing.
                          */}
                          {account.needsRate
                            ? `no ${account.currency} rate`
                            : account.empty
                              ? 'nothing planned'
                              : done
                                ? 'moved'
                                : 'click to move'}
                        </Text>
                        )}
                      </View>
                    </Pressable>

                    {/*
                      The check sits LAST, right after the figure it settles —
                      the eye reads the account, then the amount, then ticks it
                      off, which is the order the task actually happens in.

                      Its own hit target so ticking never opens the detail by
                      accident, with `hitSlop` giving a thumb-sized area without
                      making the circle itself heavy.
                    */}
                    <Pressable
                      onPress={() =>
                        done
                          ? state.toggleAccountTransfer(account.card.id)
                          : setMoving({
                              cardId: account.card.id,
                              plannedMinor: account.toTransferMinor,
                              currency: account.currency,
                            })
                      }
                      disabled={account.empty}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: done, disabled: account.empty }}
                      accessibilityLabel={
                        account.empty
                          ? `${label.primary}, nothing planned this month`
                          : done
                            ? `${label.primary}, money moved. Tap to undo.`
                            : `Mark money moved to ${label.primary}`
                      }
                      hitSlop={12}
                      style={({ pressed }) => ({
                        width: 28,
                        height: 28,
                        borderRadius: 14,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: done ? colors.completed : 'transparent',
                        borderWidth: done ? 0 : 1.5,
                        borderColor: colors.hairline,
                        opacity: pressed ? 0.6 : 1,
                      })}
                    >
                      {done ? (
                        <Ionicons name="checkmark" size={17} color={colors.inkInverse} />
                      ) : null}
                    </Pressable>
                  </Row>
                </View>
              );
            })}
          </Surface>
        </View>
      ) : null}

      {/* This month at a glance: each block answers one question in words. */}
      {views.length > 0 ? (
        <MonthGlanceCard
          month={month}
          period={state.period}
          fits={fits}
          onApplyFit={(fit) => {
            const store = useAppStore.getState();
            store.updateSubcategory(fit.id, { plannedMinor: fit.suggestedMinor });
            offerUndo(
              `${fit.name} budget set to ${formatMoney(fit.suggestedMinor, { compact: true, showCurrency: false })}`,
              () => useAppStore.getState().updateSubcategory(fit.id, { plannedMinor: fit.plannedMinor }),
            );
          }}
          onPress={() => router.push('/month')}
        />
      ) : null}
      </ScrollView>

      {/* A bill reminder with no bill of its own in "Coming up": pay it, hide it, or pick its bill. */}
      <BillNoticeSheet item={openNotice} onClose={() => setOpenNoticeId(null)} />

      {/* "Money moved": how much, when and from where. Mounted only while open,
          so it never holds a second native sheet behind another one. */}
      {moving ? (
        <MoveMoneySheet
          cardId={moving.cardId}
          plannedMinor={moving.plannedMinor}
          currency={moving.currency}
          onClose={() => setMoving(null)}
        />
      ) : null}

      {/*
        An unknown account, explained before it is added: the messages that
        named it, so the user can tell whose account it is — theirs, or a
        payee's — and only then add it, with the number and bank filled in.
      */}
      <UnknownAccountSheet
        account={unknownSheet}
        onClose={() => setUnknownSheet(null)}
        onDismiss={() => {
          const next = pendingAdd.current;
          pendingAdd.current = null;
          if (next) setAddForm(next);
        }}
        onAddAccount={(account) => {
          const digits = account.tail.replace(/\D/g, '');
          const bank = guessBankId(account.messages.map((m) => m.raw).join(' '));
          pendingAdd.current = { accountNumber: digits, bankId: bank ?? undefined };
          setUnknownSheet(null);
        }}
      />
      {addForm ? <AccountFormSheet editId={null} prefill={addForm} onClose={() => setAddForm(null)} /> : null}

      <UpgradeSheet
        visible={upgradeOpen}
        feature="smartDetect"
        onClose={() => setUpgradeOpen(false)}
      />

      {/* The add-on catalogue, one tap from the dashboard — the same
          "what do you need?" sheet Settings opens. */}
      <AddOnsSheet visible={addOnsOpen} onClose={() => setAddOnsOpen(false)} />
    </View>
  );
}

function PeriodStep({
  icon,
  label,
  onPress,
}: {
  icon: 'chevron-back' | 'chevron-forward';
  label: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        width: 34,
        height: 34,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
      })}
    >
      <Ionicons name={icon} size={18} color={colors.inkSecondary} />
    </Pressable>
  );
}

/**
 * One of the four headline figures on the hero card, as its own tile.
 *
 * Sat bare on the gradient before, which left four numbers floating in a row
 * with nothing separating them. Each now gets a translucent gradient wash —
 * lighter at the top-left, fading out — so the tile reads as a distinct
 * statistic while still letting the card's health colour show through. Drawn
 * from white alpha rather than fixed hues, so it works over every health
 * gradient without needing a variant per state.
 */
function HeroStat({ label, value }: { label: string; value: string }) {
  const { radius, space } = useTheme();
  return (
    <View style={{ flex: 1, borderRadius: radius.md, overflow: 'hidden' }}>
      <LinearGradient
        colors={['rgba(255,255,255,0.22)', 'rgba(255,255,255,0.06)']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        // Tighter horizontally than vertically: four tiles share the screen's
        // width, so side padding is the most expensive space here.
        style={{ paddingVertical: space.sm, paddingHorizontal: 6, gap: 2 }}
      >
        <Text
          variant="label"
          color="rgba(255,255,255,0.65)"
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
        >
          {label}
        </Text>
        {/*
         * Shrinks to fit rather than truncating.
         *
         * These four tiles are a fixed quarter of the screen each, but their
         * values are not a fixed width — a figure like "1,234.5K" on a 375pt
         * phone overflowed the tile and ellipsised, hiding the digits the tile
         * exists to show. `adjustsFontSizeToFit` scales the text down instead,
         * so the whole number is always readable; the floor keeps it from
         * shrinking to something illegible on the narrowest device.
         */}
        <Text
          variant="figure"
          color="#FFFFFF"
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
        >
          {value}
        </Text>
      </LinearGradient>
    </View>
  );
}

/** One tappable quick-action tile in the dashboard's action row. */
function QuickAction({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  const { colors, radius, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        flex: 1,
        alignItems: 'center',
        gap: 6,
        paddingVertical: space.md,
        borderRadius: radius.lg,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.hairline,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: 12,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.accentSoft,
        }}
      >
        <Ionicons name={icon} size={19} color={colors.accent} />
      </View>
      <Text variant="caption" tone="secondary" numberOfLines={1} style={{ fontWeight: '600' }}>
        {label}
      </Text>
    </Pressable>
  );
}

function StatRow({ label, value, color }: { label: string; value: string; color?: string }) {
  return <Stat label={label} value={value} color={color} inline />;
}

/** One overdue/soon line, with how late or close it is stated in words. */
function ReminderRow({
  reminder,
  notice,
  onPress,
}: {
  reminder: ReminderView;
  /** The biller's own reminder for this line, when one is open — its amount and due date win. */
  notice?: OpenNotice | null;
  onPress: () => void;
}) {
  const { colors, space } = useTheme();

  const overdue = notice?.daysLeft != null ? notice.daysLeft < 0 : reminder.urgency === 'overdue';
  /*
   * A CONFIRMED bill — the biller's own message gave the exact amount — reads
   * differently from a planned one: blue tile with the bill's glyph and a
   * check, the figure in blue, and "Exact bill" in words — one line, no cut. A planned
   * row is the app's estimate; this one is what is actually owed.
   */
  const confirmed = notice != null;
  const accent = overdue ? colors.danger : confirmed ? colors.accent : colors.pending;
  const amountMinor = notice?.notice.amountMinor ?? reminder.amountMinor;
  /*
   * Plain words, the way a person would say it out loud.
   *
   * "Due in 3 days" and "3 days overdue" are the language of an invoice, not of
   * someone glancing at their phone. The day count is the useful part — how
   * soon, or how late — so it leads, and the rest gets out of its way.
   */
  const days = Math.abs(reminder.daysUntil);
  const when = notice
    ? dueLabel(notice)
    : overdue
    ? days === 1
      ? 'Late by a day'
      : `Late by ${days} days`
    : reminder.daysUntil === 0
      ? 'Today'
      : reminder.daysUntil === 1
        ? 'Tomorrow'
        : `In ${days} days`;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${reminder.subcategory.name}, ${when}, ${confirmed ? 'exact bill ' : ''}${formatMoney(amountMinor)}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 12,
          backgroundColor: overdue ? colors.dangerSoft : confirmed ? colors.accentSoft : colors.pendingSoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons
          name={confirmed ? billIcon(notice.notice.biller) : overdue ? 'alert-circle' : 'time-outline'}
          size={19}
          color={accent}
        />
        {confirmed ? (
          <View
            style={{
              position: 'absolute',
              right: -3,
              bottom: -3,
              borderRadius: 8,
              backgroundColor: colors.surface,
            }}
          >
            <Ionicons name="checkmark-circle" size={15} color={colors.accent} />
          </View>
        ) : null}
      </View>

      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {reminder.subcategory.name}
        </Text>
        <Row gap={space.xs}>
          <Text variant="caption" color={accent} style={{ fontWeight: '700' }}>
            {when}
          </Text>
          {/* Category only. "money ready" used to be appended when the account
              had been funded, but whether the cash is sitting there is a
              different question from whether this bill is due — and on an
              overdue row it read as reassurance next to an alarm. */}
          <Text variant="caption" tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
            {confirmed ? '· Exact bill' : `· ${reminder.categoryName}`}
          </Text>
        </Row>
      </View>

      <Text variant="figure" color={confirmed && !overdue ? colors.accent : undefined}>
        {formatMoney(amountMinor, { compact: true })}
      </Text>
      <Ionicons name="chevron-forward" size={15} color={colors.inkMuted} />
    </Pressable>
  );
}

/**
 * A buddy loan sitting in "Coming up", beside the bills.
 *
 * Mirrors `ReminderRow`'s geometry exactly — same heights, same accent
 * treatment, same day wording — so the merged list reads as one list rather
 * than two pasted together. The one deliberate difference is the leading
 * glyph: a person's INITIAL rather than a clock, because that is what
 * distinguishes "Nuwan owes you" from "the water bill is due" at a glance.
 */
function BuddyReminderRow({
  reminder,
  onPress,
}: {
  reminder: BuddyReminderView;
  onPress: () => void;
}) {
  const { colors, space } = useTheme();

  const overdue = reminder.urgency === 'overdue';
  const accent = overdue ? colors.danger : colors.pending;

  const days = Math.abs(reminder.daysUntil);
  const when = overdue
    ? days === 1
      ? 'Late by a day'
      : `Late by ${days} days`
    : reminder.daysUntil === 0
      ? 'Today'
      : reminder.daysUntil === 1
        ? 'Tomorrow'
        : `In ${days} days`;

  // A debt the user owes is worded from their side, so the row never implies
  // someone owes them when it is the other way round.
  const owes = reminder.loan.direction === 'lent' ? 'owes me' : 'I owe them';

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${reminder.loan.personName} ${owes} ${formatMoney(reminder.remainingMinor)}, ${when}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 12,
          backgroundColor: overdue ? colors.dangerSoft : colors.pendingSoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text variant="caption" color={accent} style={{ fontWeight: '800' }}>
          {reminder.loan.personName.trim().charAt(0).toUpperCase() || '?'}
        </Text>
      </View>

      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {reminder.loan.personName}
        </Text>
        <Row gap={space.xs}>
          <Text variant="caption" color={accent} style={{ fontWeight: '700' }}>
            {when}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>
            · {owes}
          </Text>
        </Row>
      </View>

      {/* The REMAINING balance, not the original — a debt half repaid must not
          keep asking for the full amount. */}
      <Text variant="figure">{formatMoney(reminder.remainingMinor, { compact: true })}</Text>
      <Ionicons name="chevron-forward" size={15} color={colors.inkMuted} />
    </Pressable>
  );
}

function LegendDot({ shade, label }: { shade: number; label: string }) {
  return (
    <Row gap={5}>
      <View
        style={{
          width: 7,
          height: 7,
          borderRadius: 4,
          backgroundColor: `rgba(255,255,255,${shade})`,
        }}
      />
      <Text variant="caption" color="rgba(255,255,255,0.85)">
        {label}
      </Text>
    </Row>
  );
}

/**
 * A tracked item about to run out, in "Coming up".
 *
 * Deliberately shaped like `BuddyReminderRow` — same tile, same urgency accent,
 * same chevron — because the section's whole premise is that a bill, a loan and
 * a gas cylinder are the same kind of thing here: something with a date
 * attached. What differs is the trailing figure: a loan owes money, an item
 * owes a REPLACEMENT, so this row ends in the days left rather than an amount.
 */
function TrackerReminderRow({
  reminder,
  onPress,
}: {
  reminder: TrackerReminder;
  onPress: () => void;
}) {
  const { colors, space } = useTheme();

  const overdue = reminder.status === 'overdue';
  const accent = overdue ? colors.danger : colors.pending;

  const days = Math.abs(reminder.daysUntil);
  const when = overdue
    ? days === 1
      ? 'Ran out a day ago'
      : `Ran out ${days} days ago`
    : reminder.daysUntil === 0
      ? 'Due today'
      : reminder.daysUntil === 1
        ? 'Due tomorrow'
        : `${days} days left`;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${reminder.name}, ${when}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 12,
          backgroundColor: overdue ? colors.dangerSoft : colors.pendingSoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons
          name={(reminder.icon as keyof typeof Ionicons.glyphMap) ?? 'repeat-outline'}
          size={18}
          color={accent}
        />
      </View>

      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {reminder.name}
        </Text>
        <Row gap={space.xs}>
          <Text variant="caption" color={accent} style={{ fontWeight: '700' }}>
            {when}
          </Text>
          {/*
            A projection from ONE span is hedged in the row itself. The reader
            cannot see how much history is behind the date, and a guess dressed
            as a deadline is the failure this add-on exists to avoid.
          */}
          <Text variant="caption" tone="muted" numberOfLines={1}>
            · {reminder.provisional ? 'rough estimate' : 'time to replace'}
          </Text>
        </Row>
      </View>

      <Ionicons name="chevron-forward" size={15} color={colors.inkMuted} />
    </Pressable>
  );
}
