/**
 * What the predictions rest on — shown on the "How it works" screen, so the
 * person can see the numbers are real and where they came from.
 */

export interface ResearchFact {
  icon: string;
  title: string;
  body: string;
  source: string;
}

export const RESEARCH: readonly ResearchFact[] = [
  {
    icon: 'time-outline',
    title: 'The fertile window is 6 days',
    body: 'The 5 days before ovulation and the day itself. Sperm can live up to 5 days; the egg lives about a day.',
    source: 'Wilcox, Weinberg & Baird, New England Journal of Medicine, 1995',
  },
  {
    icon: 'trending-up-outline',
    title: 'The best days are just before ovulation',
    body: 'Across the couples studied, sex on one of the last 3 fertile days led to conception 27–33% of the time, including very early losses. 5 days before, about 10%. One person can differ a lot.',
    source: 'Wilcox et al., NEJM 1995 — 221 women, 625 cycles',
  },
  {
    icon: 'alert-circle-outline',
    title: 'After unprotected sex',
    body: 'Emergency pills work up to 3 or 5 days after, depending on the pill, and a copper coil up to 5 days. Sooner is better: ask a pharmacist or doctor.',
    source: 'NHS, emergency contraception',
  },
  {
    icon: 'bandage-outline',
    title: 'When to take a pregnancy test',
    body: 'From the first day of a missed period. If the period date is unclear, 21 days after the last unprotected sex.',
    source: 'NHS, doing a pregnancy test',
  },
  {
    icon: 'calendar-number-outline',
    title: 'Not everyone ovulates on day 14',
    body: 'Only 13% of cycles are 28 days. The average is 29.3 days, and ovulation day moves from cycle to cycle, so your own history matters.',
    source: 'Bull et al., npj Digital Medicine, 2019 — 612,613 cycles',
  },
  {
    icon: 'shuffle-outline',
    title: 'Even regular cycles surprise',
    body: 'Only about 3 in 10 women have their fertile window fully between days 10 and 17. That is why the app shows a range, not one day.',
    source: 'Wilcox, Dunson & Baird, BMJ, 2000',
  },
  {
    icon: 'flask-outline',
    title: 'Ovulation tests sharpen it',
    body: 'After a positive LH test, ovulation usually follows within 2 days. About 7% of cycles have a false positive, so it sharpens the guess and does not prove it.',
    source: 'ASRM, Optimizing natural fertility, 2022',
  },
  {
    icon: 'water-outline',
    title: 'Clear, stretchy mucus is a sign',
    body: 'Mucus like raw egg white is a strong sign of a fertile day. Logging it marks the day fertile, and the 3 days after as care days.',
    source: 'Billings ovulation method; Bigelow et al., Human Reproduction, 2004',
  },
  {
    icon: 'shield-outline',
    title: 'Calendar methods are not birth control',
    body: 'With typical use, up to about 1 in 4 couples a year get pregnant using fertility-awareness methods. The calendar needs regular cycles. Other contraception works better.',
    source: 'CDC, Standard Days Method and contraception, 2024; NHS, natural family planning',
  },
  {
    icon: 'heart-circle-outline',
    title: 'For couples trying',
    body: 'Have sex every 1–2 days in the fertile days, or every 2–3 days all cycle if dates are hard to predict. Over 8 in 10 couples conceive within a year. Take folic acid (400 mcg) daily before and during pregnancy.',
    source: 'ASRM 2022; NICE fertility guideline CG156',
  },
  {
    icon: 'medkit-outline',
    title: 'When to see a doctor',
    body: 'After a year of trying (6 months if 35 or older), 3 missed periods in a row, cycles under 21 or over 35 days, periods over 7 days, bleeding between periods or after sex, or periods that are very painful or heavy.',
    source: 'NHS; ASRM 2022',
  },
];

/** When counting days does not work at all. */
export const NOT_RELIABLE_WHEN: readonly string[] = [
  'On the pill, injection, implant or hormonal coil, or just after stopping one',
  'Pregnant, recently had a baby, miscarriage or abortion, or breastfeeding',
  'After emergency contraception, until a normal cycle returns',
  'With PCOS, very irregular cycles, or near menopause',
];

/** The short terms agreed to before the add-on opens. Versioned like the app's terms. */
export const CYCLE_TERMS_VERSION = 3;
export const CYCLE_CONSENT_SETTING = 'cycle_consent';

export const CYCLE_TERMS: readonly { icon: string; title: string; body: string }[] = [
  {
    icon: 'analytics-outline',
    title: 'A possibility, not a promise',
    body: 'Days are worked out from research and the periods you log. Bodies vary, so no day is 100% certain — not the best days, and not the low ones.',
  },
  {
    icon: 'shield-outline',
    title: 'Not birth control',
    body: 'Do not rely on this alone to avoid a pregnancy. It does not protect against infections. Use contraception.',
  },
  {
    icon: 'medkit-outline',
    title: 'Not medical advice',
    body: 'For health worries, a late period or trouble conceiving, talk to a doctor.',
  },
  {
    icon: 'people-outline',
    title: 'With her agreement',
    body: 'If you are tracking your wife or girlfriend, do it together and with her permission.',
  },
  {
    icon: 'lock-closed-outline',
    title: 'Private to this phone',
    body: 'Everything stays on this phone and your own backups. AI is used only when you ask: Ask AI gets the numbers only, never a name or notes; adding past periods with AI sends only the text you paste, just to read the dates. No images or files.',
  },
];

export function encodeCycleConsent(at: Date): string {
  return `${CYCLE_TERMS_VERSION}:${at.getTime()}`;
}

export function hasCycleConsent(raw: string | undefined | null): boolean {
  if (!raw) return false;
  const v = Number(raw.split(':')[0]);
  return Number.isFinite(v) && v >= CYCLE_TERMS_VERSION;
}
