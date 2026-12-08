/**
 * Everything Dayly does, as one slide each: a name, one line, and a tiny
 * real-looking example — shown on the welcome / terms screen as an animated
 * tour.
 *
 * KEEP THIS LIST CURRENT. Every new feature, add-on or big change gets a slide
 * here (or an edit to its slide) in the same change — see the `feature-tour`
 * skill (.claude/skills/feature-tour/SKILL.md). `featureTour.test.ts` checks
 * that every add-on in `miniApps.ts` has a slide, so a new add-on without one
 * fails the tests.
 */

import { miniAppById, type MiniAppId } from '~/shared/lib/miniApps';
import type { ThemeColors } from '~/shared/theme';

/** An add-on looks here as it does under Your tools and in Settings. */
const addOnColor = (id: MiniAppId) => miniAppById(id)?.color ?? 'accent';

export interface TourSlide {
  /** Stable id; add-on slides use the add-on's id. */
  key: string;
  /** Ionicons name. */
  icon: string;
  /** The colour this feature has elsewhere in the app: a theme token, or its add-on's colour. */
  color: keyof ThemeColors | (string & {});
  title: string;
  /** What it does — one line that fits a phone row (about 45 characters). */
  line: string;
  /** A small example of it in use — what the person would actually see. */
  example: string;
  /** Uses AI: the slide wears the AI mark, so nobody is surprised later. */
  ai?: boolean;
  /** An optional extra, switched on in Settings → Add-ons. */
  addOn?: boolean;
  /** Shown with a NEW badge — remove once it has been out a while. */
  isNew?: boolean;
}

export const TOUR: TourSlide[] = [
  {
    key: 'plan',
    icon: 'grid-outline',
    color: 'accent',
    title: 'Plan your month',
    line: 'Move salary to each bill, then tick it off.',
    example: 'Rent · LKR 85,000 · Paid ✓',
  },
  {
    key: 'sms',
    icon: 'chatbox-ellipses-outline',
    color: 'accent',
    title: 'Smart Detect',
    line: 'Check every bank payment. Undo any slip.',
    example: '“LKR 4,250 spent at Keells” → Groceries',
  },
  {
    key: 'bills',
    icon: 'notifications-outline',
    color: 'pending',
    title: 'Bill reminders',
    line: 'Bill reminder texts show what to pay, when.',
    example: 'Electricity · LKR 9,583.81 · Due 16 Dec',
    isNew: true,
  },
  {
    key: 'offers',
    icon: 'pricetag-outline',
    color: 'pending',
    title: 'Offers for you',
    line: 'Offers from texts, reminded before they end.',
    example: '20% off at Keells · Ends tomorrow',
    isNew: true,
  },
  {
    key: 'widgets',
    icon: 'phone-portrait-outline',
    color: 'teal',
    title: 'Lock Screen & widgets',
    line: 'Log payments right from the Lock Screen.',
    example: 'Keells · LKR 2,350 · Log it',
    isNew: true,
  },
  {
    key: 'accounts',
    icon: 'swap-horizontal-outline',
    color: 'accent',
    title: 'Accounts that add up',
    line: 'Move money; ATM cash lands in Cash wallet.',
    example: 'Online · short LKR 33,000 · Move in',
    isNew: true,
  },
  {
    key: 'loans',
    icon: 'pie-chart-outline',
    color: 'pending',
    title: 'Loans & income',
    line: 'What you owe, what comes in, what is left.',
    example: 'Car loan · 14 of 60 paid',
  },
  {
    key: 'search',
    icon: 'search-outline',
    color: 'accent',
    title: 'Search everything',
    line: 'One search for bills, SMS and documents.',
    example: '“sugar last 3 months” → 2 results',
  },
  {
    key: 'backup',
    icon: 'cloud-upload-outline',
    color: 'completed',
    title: 'Backup & App lock',
    line: 'Encrypted Drive backups, locked with Face ID.',
    example: 'Backed up today · 9:41',
  },
  {
    key: 'reminders',
    icon: 'alarm-outline',
    color: addOnColor('reminders'),
    title: 'Reminders that ring',
    line: 'Rings until you tap Got it, even on silent.',
    example: 'Pay rent · 6:00 PM · Got it ✓',
    addOn: true,
    isNew: true,
  },
  {
    key: 'health',
    icon: 'heart-outline',
    color: addOnColor('health'),
    title: 'Health records',
    line: 'Lab reports explained in simple words.',
    example: 'Blood sugar 101 · a little high ↑',
    ai: true,
    addOn: true,
    isNew: true,
  },
  {
    key: 'documents',
    icon: 'folder-open-outline',
    color: addOnColor('documents'),
    title: 'Documents',
    line: 'PDFs and photos in folders, with tags.',
    example: 'Insurance › Car policy 2026.pdf',
    addOn: true,
  },
  {
    key: 'links',
    icon: 'albums-outline',
    color: addOnColor('links'),
    title: 'Collections',
    line: 'Save reels, posts and places from any app.',
    example: 'Ella ideas · 12 links · 3 been there',
    addOn: true,
    isNew: true,
  },
  {
    key: 'trips',
    icon: 'airplane-outline',
    color: addOnColor('trips'),
    title: 'Trip planner',
    line: 'AI plans each day: photos, route and km.',
    example: 'Ella · 3 days · 42 km · 1 h 10 min',
    ai: true,
    addOn: true,
    isNew: true,
  },
  {
    key: 'cycle',
    icon: 'flower-outline',
    color: addOnColor('cycle'),
    title: 'Periods & best days',
    line: 'Periods, fertile days and the best days.',
    example: 'Best days · 12–14 Dec · High chance',
    ai: true,
    addOn: true,
    isNew: true,
  },
  {
    key: 'fuel',
    icon: 'car-outline',
    color: addOnColor('fuel'),
    title: 'Fuel & vehicles',
    line: 'Mileage, trip costs, service reminders.',
    example: 'Engine oil · due in 300 km',
    ai: true,
    addOn: true,
    isNew: true,
  },
  {
    key: 'buddyloans',
    icon: 'people-outline',
    color: addOnColor('buddyloans'),
    title: 'Buddy loans',
    line: 'Money lent to friends, and when it is back.',
    example: 'Nimal owes LKR 15,000 · due Friday',
    addOn: true,
  },
  {
    key: 'trackers',
    icon: 'repeat-outline',
    color: addOnColor('trackers'),
    title: 'Usage tracker',
    line: 'How long things last, and when to rebuy.',
    example: 'Gas cylinder · lasts ~32 days',
    addOn: true,
  },
];
