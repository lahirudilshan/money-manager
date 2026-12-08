/**
 * The terms the user agrees to before using the app, said in plain words.
 *
 * Versioned: raise TERMS_VERSION when the terms change in a way that matters
 * (a new kind of data leaves the phone, a new AI use), so the stored
 * acceptance records which terms were agreed to. Raising it does NOT show the
 * welcome / "What's new" screen again: one "I agree" is enough, and the
 * current terms stay readable in Settings → Terms.
 */
export const TERMS_VERSION = 15;

export const TERMS_SETTING = 'terms_accepted';

/** Stored as "<version>:<epoch ms>". */
export function encodeAcceptance(version: number, at: Date): string {
  return `${version}:${at.getTime()}`;
}

export function readAcceptance(raw: string | undefined | null): { version: number; at: Date } | null {
  if (!raw) return null;
  const [v, ms] = raw.split(':').map(Number);
  if (!Number.isFinite(v) || !Number.isFinite(ms) || ms <= 0) return null;
  return { version: v, at: new Date(ms) };
}

/** Whether this person has agreed at all, to any version — the gate for the welcome screen. */
export function hasEverAccepted(raw: string | undefined | null): boolean {
  return readAcceptance(raw) !== null;
}

export function isCurrentAcceptance(raw: string | undefined | null): boolean {
  const accepted = readAcceptance(raw);
  return accepted !== null && accepted.version >= TERMS_VERSION;
}

export interface TermsSection {
  key: string;
  icon: string;
  /** Short and plain, so the whole page can be read at a glance. */
  title: string;
  /** One sentence: the part that matters. */
  summary: string;
  /** The rest, behind "More". */
  points: string[];
}

/** The terms themselves: one line each, details one tap away. */
export const TERMS: TermsSection[] = [
  {
    key: 'data',
    icon: 'phone-portrait-outline',
    title: 'Your data is yours',
    summary: 'Everything is saved on this phone. We cannot see it.',
    points: [
      'Dayly has no account for you and no server holding your data.',
      'To get better for everyone, Dayly shares a little with other users, with no name or account attached: a shop\'s name with the kind of spending you filed it under (like "fuel"), and which kinds of spending you track without a budget (like bank charges). Never your category names, amounts, balances or messages.',
      'Everything on this phone is stored encrypted. If you connect Google Drive, backups and photos go to your own Drive, encrypted with your backup password first.',
      'When you save a link, Dayly opens that page once to get its title and picture — the site sees the visit, as if you had opened it. TikTok and YouTube links also ask TikTok or YouTube for the video title.',
      'Trip-plan places are looked up on OpenStreetMap, which also draws the map and works out the drive between stops; their photos come from Wikipedia and Wikimedia Commons. Only place names and their map points are sent.',
    ],
  },
  {
    key: 'ai',
    icon: 'sparkles-outline',
    title: 'AI is your choice',
    summary: 'Google Gemini can explain your lab reports, fill in forms from a photo (garage bills, fill-ups) and answer your questions. Only when you ask, with only what you allow.',
    points: [
      'When you ask a question, only the parts you allowed are sent with it: health records, money, or vehicles, trackers and documents. Each has its own switch.',
      'Money sends your plan, balances by bank, spending per line, the shops you pay most and your last few weeks of payments — never account or card numbers, SMS text or notes.',
      'A garage invoice or fill-up photo is sent only when AI is on and you attach one, to fill in the form, with your vehicle type and its maintenance list.',
      'Matching the maintenance schedule to your model sends only the make, model, year and engine you typed, with the maintenance list.',
      'A trip plan is made only when you ask, in the Trip planner. It sends the trip\'s place, dates, how many are going and how you like to travel, and the titles, captions, addresses and your notes of the links in the collections you add to it.',
      'In Periods & best days, Ask AI sends only cycle numbers — lengths, days and test results — never a name or notes. Adding past periods with AI sends only the text you paste, to read the dates. It takes no images or files. Cycle lengths and predictions are worked out on your phone.',
      'Asking AI to suggest add-ons sends only the sentence you typed and the list of add-ons.',
      'Asking AI what an unknown account is sends only the few SMS messages about that account, with long numbers hidden, and the names of your bill lines. Only when you tap Ask AI.',
      'When AI is on, Smart Detect can learn: a bank SMS your phone could not read is sent once with every number hidden, and an unknown shop is sent by name only. The phone then reads them by itself. Message formats confirmed on several phones are shared, with no numbers or names. A message you teach yourself (“Tell Dayly what it is”) is learned on your phone and never sent. Turn it off in Settings → AI features.',
      'Some questions are also searched on Google.',
      'It is free. Dayly never turns on billing.',
      'You can get your own free Gemini with your Google email.',
      'Dayly does not keep or read what you send or search.',
      'AI can make mistakes. Check with a doctor.',
      'Turn it off any time in Settings → AI features.',
    ],
  },
  {
    key: 'advice',
    icon: 'medkit-outline',
    title: 'Not advice',
    summary: 'Dayly helps you keep track. It does not replace a doctor or a bank.',
    points: [
      'Check important numbers, like bills and test results, yourself.',
      'Periods & best days shows possibilities, not certainties. It is not birth control and not a pregnancy test.',
    ],
  },
  {
    key: 'care',
    icon: 'shield-checkmark-outline',
    title: 'Keep it safe',
    summary: 'Turn on App lock and make backups.',
    points: [
      'Without a backup, a lost phone means lost data.',
      'Keep your backup password somewhere safe. If it is forgotten, encrypted backups cannot be opened — by anyone.',
    ],
  },
  {
    key: 'use',
    icon: 'document-text-outline',
    title: 'Fair use',
    summary: 'The app is given as it is. We will ask again if these terms change.',
    points: ['We work hard to keep it correct, but we cannot promise it has no mistakes.'],
  },
];
