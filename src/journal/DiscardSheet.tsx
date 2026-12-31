import { ACCOUNT_PROBLEMS, DELETED_LINE } from '../listen/consent';
import { Sheet, type SheetButton } from './Sheet';
import type { AskedDiscard } from './useJournal';
import { madeLine, titleOf } from './words';

const TITLES: Record<AskedDiscard['step'], string> = {
  ask: 'Discard this Listen?',
  failed: 'Discard this Listen?',
  discarded: 'Discarded',
  posted: 'Posted',
};

const PROBLEMS: Record<NonNullable<AskedDiscard['problem']>, string> = {
  ...ACCOUNT_PROBLEMS,
  'not-discarded': 'It was not discarded. Try again.',
  'still-there':
    'We could not confirm that it was discarded. When Magora last checked, it was still in your account. Try again.',
  unknown:
    'We could not confirm that it was discarded. Check your connection and that you are signed in, then try again.',
};

function linesOf({ listen, step }: AskedDiscard): string[] {
  if (step === 'discarded') return [DELETED_LINE];
  if (step === 'posted') return ['This Listen is posted, so it was not discarded.'];
  return [
    titleOf(listen),
    madeLine(listen),
    'This deletes the Listen from your account. It cannot be undone. The app cannot delete its recording, which may still be on the server.',
  ];
}

type Props = { asked: AskedDiscard; discarding: boolean; onDiscard: () => void; onSignIn: () => void; onClose: () => void };

/** Asks before a private Listen is deleted, and says what came of it. Mount it to open it. */
export function DiscardSheet({ asked, discarding, onDiscard, onSignIn, onClose }: Props) {
  const { step, problem } = asked;
  const open = step === 'ask' || step === 'failed';
  const buttons: SheetButton[] = [];
  if (open) {
    buttons.push({ id: 'discard', label: discarding ? 'Discarding…' : 'Discard', waiting: discarding, onPress: onDiscard });
    if (!discarding && (problem === 'signed-out' || problem === 'wrong-account')) {
      buttons.push({ id: 'sign in', label: 'Sign in', onPress: onSignIn });
    }
    // After a try that may have worked, or still can, it may not be kept.
    const leave = step === 'failed' ? 'Close' : 'Keep it';
    buttons.push({ id: 'leave', primary: true, label: leave, waiting: discarding, atOnce: true, onPress: onClose });
  } else buttons.push({ id: 'done', primary: true, label: 'Done', onPress: onClose });
  return (
    <Sheet
      title={TITLES[step]}
      step={step}
      lines={linesOf(asked)}
      wrong={open && !discarding && problem ? PROBLEMS[problem] : null}
      isNews={!open}
      buttons={buttons}
      onClose={onClose}
    />
  );
}
