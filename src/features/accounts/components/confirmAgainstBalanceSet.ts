import { Alert } from 'react-native';
import { balanceSetEarlier, justBefore, type CheckpointLike } from '~/features/accounts/logic/balanceSetEarlier';
import { to12Hour } from '~/shared/lib/dates';

interface Source {
  history: { checkpoints: readonly CheckpointLike[] };
  cards: readonly { id: string; nickname: string | null }[];
}

/**
 * Save an entry, first asking whether a balance typed in earlier today
 * already included it (see `balanceSetEarlier`). "Already in it" dates the
 * entry just before that balance, so it explains the figure instead of
 * coming off it a second time. No such balance → saves straight away.
 */
export function confirmAgainstBalanceSet(
  state: Source,
  cardId: string | null | undefined,
  date: Date,
  save: (date: Date) => void,
): void {
  const checkpoint = balanceSetEarlier(state.history.checkpoints, cardId, date);
  if (!checkpoint) {
    save(date);
    return;
  }
  const name = state.cards.find((c) => c.id === cardId)?.nickname ?? 'this account';
  const at = new Date(checkpoint.at);
  Alert.alert(
    'Already in that balance?',
    `You set ${name}'s balance at ${to12Hour(`${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`)} today. Was this spent before that?`,
    [
      { text: 'Yes, already in it', onPress: () => save(justBefore(checkpoint)) },
      { text: 'No, spent after', onPress: () => save(date) },
    ],
  );
}
