import { ACCOUNT_PROBLEMS, consentLines, POSTED_LINE } from '../listen/consent';
import { Sheet, type SheetButton } from './Sheet';
import type { AskedPost } from './useJournal';
import { madeLine, voicesIn } from './words';

const TITLES: Record<AskedPost['step'], string> = {
  ask: 'Post this Listen?',
  posted: 'Posted',
  gone: 'This Listen is gone',
};

function linesOf({ listen, step }: AskedPost): string[] {
  if (step === 'posted') return [POSTED_LINE];
  if (step === 'gone') {
    // Not whether it was ever public: an earlier try, or the portal, can have posted it.
    return ['It is no longer in your account. It may have been deleted somewhere else.'];
  }
  return [
    // Nothing was hidden or cut short here, so "not listed here" below is about these.
    `Heard: ${voicesIn(listen).join(', ')}.`,
    madeLine(listen),
    ...consentLines('not-kept'),
    'If you described the place on the Magora portal, its habitat, canopy, water and disturbance are public too.',
    ...(listen.range_status === 'quarantined' ? ['Its clearest sound is unusual for this area, so it may be kept off the map.'] : []),
  ];
}

function problemOf({ listen, step, problem }: AskedPost, posting: boolean): string | null {
  if (step !== 'ask' || posting) return null;
  if (problem) {
    const doubt = listen.tried === 'no-answer' ? ' An earlier try to post this got no answer, so it may be on the map.' : '';
    return ACCOUNT_PROBLEMS[problem] + doubt;
  }
  if (listen.tried === 'no-answer') return 'We could not confirm the post, so it may be on the map. Post again to be sure.';
  if (listen.tried === 'still-private') {
    return 'The post got no answer. When Magora checked after that, this Listen was still private. Check your connection, then try again.';
  }
  return null;
}

type Props = { asked: AskedPost; posting: boolean; onPost: () => void; onSignIn: () => void; onClose: () => void };

/** Asks before a Listen is made public, and says what came of it. Mount it to open it. */
export function PostSheet({ asked, posting, onPost, onSignIn, onClose }: Props) {
  const { listen, step, problem } = asked;
  const buttons: SheetButton[] = [];
  if (step === 'ask') {
    buttons.push({ id: 'post', primary: true, label: posting ? 'Posting…' : 'Post to the map', waiting: posting, onPress: onPost });
    if (!posting && (problem === 'signed-out' || problem === 'wrong-account')) {
      buttons.push({ id: 'sign in', label: 'Sign in', onPress: onSignIn });
    }
    const leave = listen.tried === 'no-answer' ? 'Close' : 'Keep it private';
    buttons.push({ id: 'leave', label: leave, waiting: posting, atOnce: true, onPress: onClose });
  } else buttons.push({ id: 'done', primary: true, label: 'Done', onPress: onClose });
  return (
    <Sheet
      title={TITLES[step]}
      step={step}
      lines={linesOf(asked)}
      wrong={problemOf(asked, posting)}
      isNews={step !== 'ask'}
      buttons={buttons}
      onClose={onClose}
    />
  );
}
