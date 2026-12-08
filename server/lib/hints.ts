import 'server-only';

/**
 * Keyword-based hint inference — the shipped half of detection.
 *
 * This moved here from the device so the rules can be corrected without
 * shipping an app update: a bank renames itself, a new supermarket chain opens,
 * a keyword turns out to fire too broadly, and today that is a deploy rather
 * than a release cycle and a wait for users to update.
 *
 * The device still PARSES the message — the text never leaves it. What arrives
 * here is the merchant string and the transaction's shape, and what goes back is
 * a decided category. That split is deliberate: inference benefits from being
 * central, parsing does not, and parsing is the part that touches the raw SMS.
 *
 * The lists are the Sri Lankan bank/utility wording that real alerts use.
 * Extending: add a keyword, add a case to e2e.mjs, deploy.
 */

import type { Hint } from './contract';

/**
 * Keyword patterns per hint. The ORDER OF ENTRIES is the tie-break when a
 * message matches more than one — utilities and loans win over the broad
 * transfer/income buckets, because "transfer" appears in a great many alerts
 * that are really about something more specific.
 */
const HINT_KEYWORDS: [Hint, RegExp[]][] = [
  ['water', [/\bwater\b/i, /\bnwsdb\b/i, /national water supply/i, /water board/i]],
  [
    'electricity',
    [/\belectricity\b/i, /\bceb\b/i, /\bleco\b/i, /ceylon electricity/i, /electricity board/i],
  ],
  [
    'telecom',
    [
      /\bdialog\b/i,
      /\bmobitel\b/i,
      /\bhutch\b/i,
      /\bairtel\b/i,
      /\bslt\b/i,
      /\bstarlink\b/i,
      /axiata/i,
      /\breload\b/i,
      /\bpostpaid\b/i,
      /\bprepaid\b/i,
      /*
       * The service words, not just the provider names.
       *
       * These live in HINT_SELF_WORDS too, but that list only matches a BILL's
       * own name — so a message reading "STARLINK INTERNET" matched nothing at
       * all, because no provider pattern above knew the brand and `internet`
       * was not a message-level keyword anywhere. Any biller the list has never
       * heard of is still recognisable when it names the service it sells,
       * which is what these two cover.
       *
       * `internet` must NOT match "internet banking", which is how a great many
       * banks describe the CHANNEL a transfer went through — "Transfer via
       * Internet Banking" is a transfer, and a grocery bought online is still
       * groceries. Without the guard this keyword hijacked both, turning a
       * broad improvement into a broad regression.
       */
      /\binternet\b(?!\s*banking\b)/i,
      /\bbroadband\b/i,
    ],
  ],
  /*
   * Eating out, checked BEFORE groceries — mirrors the client list.
   *
   * Entry order is the tie-break, and the two overlap: "UBER EATS" and "FOOD
   * CITY" both read as food. Delivery and restaurant names are the more
   * specific answer, so they get first refusal. "food city" stays a grocery
   * phrase below and is untouched.
   */
  [
    'dining',
    [
      /\buber\s*eats\b/i,
      /\bpick\s*me\s*food/i,
      /\bfood\s*panda\b/i,
      /\bfoodpanda\b/i,
      /\bglovo\b/i,
      /\bdeliveroo\b/i,
      /\brestaurant\b/i,
      /\bcafe\b/i,
      /\bbakery\b/i,
      /\bpizza\b/i,
      /\bkfc\b/i,
      /\bmcdonald/i,
      /\bburger\s*king\b/i,
      /\bdomino/i,
      /\bsubway\b/i,
      /\bstarbucks\b/i,
      /\bdinner\b/i,
      /\blunch\b/i,
      /\bbreakfast\b/i,
      /\beat(?:ing)?\s*out\b/i,
      /\btake\s*away\b/i,
      /\bfood\s*delivery\b/i,
      /\bshort\s*eats?\b/i,
    ],
  ],
  // Car care before groceries: "AUTO CARE SUPER CENTER" is not a supermarket.
  [
    'vehicle',
    [
      /\bauto\s*(?:care|parts?|spares?|mobiles?|service|centre|center|zone|world|mart|tec)\b/i,
      /\bautomobiles?\b/i, /\bautomotive\b/i, /\bmotors\b/i, /\bmotor\s*(?:works|spares?|parts?)\b/i,
      /\btyres?\b/i, /\btires\b/i, /\bspare\s*parts?\b/i, /\bgarage\b/i,
      /\bservice\s*(?:centre|center|station)\b/i, /\bcar\s*(?:care|wash|service|spa)\b/i,
      /\blube\b/i, /\blubricants?\b/i, /\bvehicle\s*(?:service|repair|parts?)\b/i,
    ],
  ],
  [
    'groceries',
    [
      /\bkeells\b/i,
      /\bcargills\b/i,
      /\bfood city\b/i,
      /\barpico\b/i,
      /\bglomark\b/i,
      /\bsupermarket\b/i,
      /\bsuper\b/i,
      /\bfresh\b/i,
      /\bmart\b/i,
    ],
  ],
  [
    'fuel',
    [
      /\bfuel\b/i,
      // Named whole, or "mart" ties with "fuel" and groceries, listed first, wins.
      /\bfuel\s*(?:mart|station)\b/i,
      /\bpetrol\b/i,
      /\bdiesel\b/i,
      /\bceypetco\b/i,
      /\bioc\b/i,
      /filling station/i,
    ],
  ],
  [
    'subscription',
    [
      /\bsubscription\b/i,
      /\bdistrokid\b/i,
      /\bnetflix\b/i,
      /\bspotify\b/i,
      /\byoutube\b/i,
      /\banthropic\b/i,
      /\bclaude\b/i,
      /\bopenai\b/i,
      /\bgoogle\b/i,
      /\bicloud\b/i,
      /\bapple\.com\b/i,
    ],
  ],
  ['loan', [/\bloan\b/i, /\blease\b/i, /\binstal{1,2}ment\b/i, /Reason\s*:\s*MB:loan/i]],
  /*
   * ATM before fees: an ATM e-receipt itemises its own "Txn Fee", so testing
   * fee wording first tags every cash withdrawal as a bank charge.
   */
  /*
   * Health, BEFORE `atm` and `groceries`.
   *
   * Two reasons for the position. NDB prints "ATM POS Transaction" on a card
   * payment, so the atm rule below claimed a 1,124.20 purchase at a chemist and
   * labelled it "ATM cash". And a shop called "Pharmacy & Grocery" contains the
   * word grocery, so the groceries rule would take it — but someone at a
   * chemist's counter is buying medicine, and the pharmacy word is the more
   * specific signal.
   *
   * `health` already existed as a tag with these words in HINT_SELF_WORDS,
   * which matches BILL NAMES. Nothing matched them in a MESSAGE, so every
   * pharmacy and hospital payment arrived with no suggestion at all.
   */
  [
    'health',
    [
      /\bpharmac/i,
      /\bchemist/i,
      /\bhospital\b/i,
      /\bmedical\b/i,
      /\bmedicine\b/i,
      /\bclinic\b/i,
      /\bdental\b/i,
      /\bnawaloka\b/i,
      /\basiri\b/i,
      /\bdurdans\b/i,
      /\blanka\s+hospital/i,
    ],
  ],
  /*
   * Getting about, AFTER `fuel` so a filling station keeps its own tag.
   *
   * `transport` was declared as a tag and had no patterns anywhere, so a
   * railway ticket in the user's history matched nothing at all and the card
   * said "Needs a category" on a message that plainly says RAILWAY.
   */
  [
    'transport',
    [
      /\brailway\b/i,
      /\bpickme\b/i,
      /\buber\b/i,
      /\btaxi\b/i,
      /\bbus\s+(?:ticket|fare|pass)\b/i,
      /\btrain\s+(?:ticket|fare)\b/i,
      /\bparking\b/i,
      /\btoll\b/i,
    ],
  ],
  ['atm', [/\batm\b/i, /\bwithdrawal\b/i, /cash withdrawal/i]],
  /*
   * Bank fees. AFTER `atm` (an ATM e-receipt itemises its own "Txn Fee", and
   * the transaction is the withdrawal, not the fee) and BEFORE `transfer`
   * ("CEFTS Transfer Charges" matches both, and the more specific rule must
   * win). Mirrors HINT_KEYWORDS in src/core/smsCategoryHints.ts — the two must
   * agree, or a message is categorised differently depending on whether the
   * network was up.
   */
  [
    'bank_charge',
    [
      /\b(?:transfer|txn|transaction|service|handling|processing|annual|monthly|late|overdraft|atm)\s+(?:\w+\s+)?(?:charge|charges|fee|fees)\b/i,
      /\bstamp\s+duty\b/i,
      /\bcommission\b/i,
      /\bcharges?\s*(?:applied|debited)\b/i,
    ],
  ],
  ['transfer', [/\btransfer\b/i, /\bcefts\b/i, /\bslips\b/i, /\bctb\b/i]],
  ['income', [/\bsalary\b/i, /\bpayroll\b/i, /\bdividend\b/i, /\brefund\b/i]],
];

/**
 * The single best hint for a piece of text, or null when nothing matches.
 *
 * `text` is the MERCHANT and any label the device extracted — never the raw
 * message. The endpoint enforces that; this function simply cannot tell the
 * difference, which is why the check lives at the boundary.
 */
export function inferHint(text: string): Hint | null {
  if (!text) return null;
  /*
   * The most SPECIFIC match wins, not the first declared.
   *
   * First-match-wins made correctness a property of list order: "debited ... as
   * ATM Withdrawal Fee" matched the one-word `/\batm\b/` before reaching the
   * fee patterns, so a bank charge was classified as a cash withdrawal. Scoring
   * by the length of the matched phrase decides it on evidence instead, and
   * list order survives only as the tiebreak.
   *
   * Must stay identical to `inferCategoryHint` in the app — a message has to
   * classify the same way whether or not the network was up.
   */
  let best: Hint | null = null;
  let bestScore = 0;

  for (const [hint, patterns] of HINT_KEYWORDS) {
    let longest = 0;
    for (const pattern of patterns) {
      const found = text.match(pattern);
      if (found && found[0].length > longest) longest = found[0].length;
    }
    // Strictly greater, so an earlier entry wins a tie.
    if (longest > bestScore) {
      bestScore = longest;
      best = hint;
    }
  }

  return best;
}

/**
 * Words a line may use to name a hint's own category.
 *
 * The keyword lists above are tuned to recognise MESSAGES, where the useful
 * signals are merchant and biller names. Board LINES are named the other way
 * round — after the category itself — and several hints had no pattern for
 * their own name, so a line called "Groceries" did not match the groceries
 * hint while "Electricity" matched electricity purely by coincidence of
 * appearing in both roles.
 *
 * That asymmetry silently cost the strongest ranking signal (worth 0.45) on
 * exactly the plainly-named lines most users create.
 */
const HINT_SELF_WORDS: Record<Hint, RegExp[]> = {
  water: [/\bwater\b/i],
  electricity: [/\belectric(?:ity)?\b/i, /\bpower\b/i],
  telecom: [/\bphone\b/i, /\bmobile\b/i, /\binternet\b/i, /\bbroadband\b/i, /\btelecom\b/i, /\bwi-?fi\b/i],
  /*
   * "food" here must mean the AT-HOME kind — mirrors the client.
   *
   * The two food lines are "Groceries (home food)" and "Eating out & delivery",
   * so a bare `\bfood\b` made the grocery line answer to the `dining` tag too
   * and a delivery order was scored against groceries.
   */
  groceries: [/\bgrocer(?:y|ies)\b/i, /\bhome\s*food\b/i, /\bshopping\b/i],
  fuel: [/\bfuel\b/i, /\bpetrol\b/i, /\bdiesel\b/i, /\bgas\b/i],
  subscription: [/\bsubscription(?:s)?\b/i, /\bstreaming\b/i],
  loan: [/\bloan(?:s)?\b/i, /\blease\b/i, /\bdebt\b/i, /\bcredit\b/i],
  transfer: [/\btransfer(?:s)?\b/i, /\bcash\b/i],
  atm: [/\batm\b/i, /\bcash\b/i, /\bwithdrawal\b/i],
  income: [/\bsalary\b/i, /\bincome\b/i, /\bwage(?:s)?\b/i, /\bpay\b/i],
  bank_charge: [/\bbank\b/i, /\bcharge(?:s)?\b/i, /\bfee(?:s)?\b/i, /\bduty\b/i],
  /*
   * The wider tags, named as a BILL LINE would name itself.
   *
   * Mirrors the client list exactly (see the note above): these let a
   * health-tagged message find an existing "Medicine" or "Doctor" line instead
   * of proposing a new one.
   */
  health: [/\bhealth\b/i, /\bmedic(?:al|ine)\b/i, /\bdoctor\b/i, /\bhospital\b/i, /\bpharmac/i],
  // "delivery"/"takeaway" so the "Eating out & delivery" line answers to this
  // tag by every part of its name.
  dining: [
    /\bdining\b/i, /\brestaurant\b/i, /\beat(?:ing)?\s*out\b/i, /\bcafe\b/i,
    /\bdelivery\b/i, /\btake\s*away\b/i,
  ],
  clothing: [/\bcloth(?:es|ing)\b/i, /\bapparel\b/i, /\bfashion\b/i],
  education: [/\beducation\b/i, /\btuition\b/i, /\bschool\b/i, /\bclasses\b/i],
  transport: [/\btransport\b/i, /\btaxi\b/i, /\bbus\b/i, /\btravel\b/i],
  entertainment: [/\bentertainment\b/i, /\bcinema\b/i, /\bmovies?\b/i, /\bleisure\b/i],
  // "home" must not swallow "Groceries (home food)" — mirrors the client.
  household: [/\bhousehold\b/i, /\bhome\b(?!\s*food)/i, /\bfurniture\b/i, /\bappliance/i],
  insurance: [/\binsurance\b/i, /\bassurance\b/i, /\bpremium\b/i],
  pet: [/\bpets?\b/i, /\bvet\b/i, /\banimal\b/i, /\bpaw\b/i],
  vehicle: [/\bvehicle\b/i, /\bservice\b/i, /\brepairs?\b/i, /\bcar\b/i, /\bbike\b/i, /\bspare/i, /\btyres?\b/i],
};

/**
 * Whether a board line plausibly belongs to a hint, by running both the message
 * keywords and the category's own names against the line's name and group.
 *
 * Two ways to match, and both matter: the keywords recognise a hand-named "CEB
 * bill" as electricity without it appearing in any catalog, and the self-words
 * recognise a plainly-named "Groceries".
 */
export function lineMatchesHint(hint: Hint, lineText: string): boolean {
  const keywords = HINT_KEYWORDS.find(([candidate]) => candidate === hint)?.[1] ?? [];
  if (keywords.some((pattern) => pattern.test(lineText))) return true;

  return HINT_SELF_WORDS[hint].some((pattern) => pattern.test(lineText));
}
