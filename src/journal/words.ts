// What the Journal says about each of a person's own Listens.
import { voicesOf } from '../lib/species';
import { listenTitle } from '../map/words';
import type { OwnListen } from './useJournal';

/** The voices to name. None before it is worked out. */
export const voicesIn = ({ status, species }: OwnListen) => (status === 'complete' ? voicesOf(species) : []);

/** Not a recording of an outing: that is public as part of it, so it would be public twice. */
export const canPost = (listen: OwnListen) => !listen.published && listen.session_id === null && voicesIn(listen).length > 0;

/** Whatever its status. Not a posted one, nor a recording of an outing. The server checks both again. */
export const canDiscard = (listen: OwnListen) => !listen.published && listen.session_id === null;

export function titleOf(listen: OwnListen): string {
  if (listen.status === 'failed') return 'We could not hear this one';
  if (listen.status !== 'complete') return 'No voices yet';
  const voices = voicesIn(listen);
  return voices.length ? listenTitle({ voices }) : 'No voices we could name';
}

export const madeLine = ({ detected_at }: OwnListen) =>
  `Made on ${new Date(detected_at).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })}.`;

function postedLine(listen: OwnListen): string {
  if (listen.range_status === 'quarantined') return 'Posted, but kept off the map: its clearest sound is unusual for this area.';
  if (!voicesIn(listen).length) return 'Posted, but the map leaves it out: it has no voice to name.';
  return 'Posted: anyone can see it.';
}

function ownLine(listen: OwnListen): string {
  const { status, published, session_id, tried } = listen;
  // The server shows no one else a Listen that is not `complete`, whatever else is set on it.
  if (status === 'failed') return 'Something went wrong while working out who was there, so there is nothing to post.';
  if (status !== 'complete') {
    const next = published ? 'It is posted, and becomes public when that is done.' : 'Come back in a few minutes.';
    return `Magora is still working out who was there. ${next}`;
  }
  if (published) return postedLine(listen);
  if (session_id !== null) return 'It is public if that outing is posted, which is done there.';
  if (tried === 'no-answer') return 'The last try to post it got no answer, so it may be public. Post it again to be sure.';
  if (tried === 'still-private') return 'Private when Magora last checked. The last try to post it got no answer.';
  if (!voicesIn(listen).length) return 'Private. It has no voice to name, so there is nothing to post.';
  return 'Private: in your account, and not on the map.';
}

/** Whether it is public, as far as is known, and why. */
export const stateLine = (listen: OwnListen) =>
  (listen.session_id !== null ? 'From an outing on the Magora portal. ' : '') + ownLine(listen);
