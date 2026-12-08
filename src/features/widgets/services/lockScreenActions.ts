import { Directory, File } from 'expo-file-system';
import { draftCanCreateLine } from '~/features/sms/logic/hintCatalog';
import { subcategoryRepo } from '~/db/repositories/board';
import { canUse } from '~/features/budget/logic/plans';
import type { AppState } from '~/store/useAppStore';
import { detectDir, markLater, publishDetect } from '~/features/widgets/services/widgetSync';

/**
 * Apply what was pressed on the Smart Detect lock-screen card or the "To
 * review" widget.
 *
 * The buttons run natively (LogDetectedIntent / LaterDetectedIntent in
 * plugins/ios/ReminderWidgets/DaylyDetectIntents.swift), possibly while no
 * JavaScript is running, so each press is a file in
 * Documents/.smart-detect/actions/. This reads them oldest first and does
 * what the dashboard's buttons do. Called from the SMS inbox poll, which runs
 * every two seconds while the app is alive — and the app is woken to run the
 * button, so a press lands within moments.
 */

const ACTIONS = 'actions';
/** A press whose draft never shows up (already handled elsewhere) is dropped after this. */
const MAX_AGE_MS = 24 * 3600_000;

interface PressedAction {
  action: 'log' | 'later';
  draftId: string;
  at: number;
}

export type LogOutcome = 'logged' | 'needs-choice' | 'missing';

/**
 * "Log it" — exactly the dashboard's onConfirm: log against the matched bill,
 * or create/reuse the line the hint points at.
 */
export function logDraftFromLockScreen(get: () => AppState, draftId: string): LogOutcome {
  const state = get();
  const draft = state.smsDrafts.find((d) => d.id === draftId);
  if (!draft) return 'missing';
  if (!canUse(state.plan, 'smartDetect')) return 'needs-choice';
  // ATM cash is a move into the Cash wallet, never spending — same as Home.
  if (draft.parsed.kind === 'atm' && draft.parsed.direction !== 'credit') {
    state.moveDraftToWallet(draft.id);
    return 'logged';
  }
  if (draft.subcategoryId) {
    state.confirmDraft(draft.id);
    return 'logged';
  }
  // Same as Home: a transfer in with no line to go on is money in to the account.
  if (!draftCanCreateLine(draft, subcategoryRepo.allIncludingArchived()) && state.logDraftAsMoneyIn(draft.id)) {
    return 'logged';
  }
  return state.createLineForDraft(draft.id) === null ? 'needs-choice' : 'logged';
}

export function applyLockScreenActions(get: () => AppState, now = Date.now()): number {
  let applied = 0;
  let dir: Directory;
  try {
    dir = new Directory(detectDir(), ACTIONS);
    if (!dir.exists) return 0;
  } catch {
    return 0;
  }

  const files = dir
    .list()
    .filter((entry): entry is File => entry instanceof File && entry.name.endsWith('.json'))
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const file of files) {
    let pressed: PressedAction | null = null;
    try {
      pressed = JSON.parse(file.textSync()) as PressedAction;
    } catch {
      // Mid-write; the next poll reads it.
      continue;
    }
    let done = true;
    if (pressed.action === 'later') {
      markLater(pressed.draftId);
    } else if (pressed.action === 'log') {
      const outcome = logDraftFromLockScreen(get, pressed.draftId);
      // A draft not loaded yet (cold start) is retried until it is, or stale.
      if (outcome === 'missing' && now - pressed.at < MAX_AGE_MS && get().smsDrafts.length === 0) done = false;
      // 'needs-choice' (no category home for the hint): the draft simply stays
      // in the app's queue and the "To review" widget, for the picker.
    }
    if (done) {
      try {
        file.delete();
      } catch {
        // Deleted already.
      }
      applied += 1;
    }
  }

  if (applied > 0) publishDetect(get());
  return applied;
}
