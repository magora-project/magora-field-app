// What is said around posting a Listen, by every screen that can post one.

// Rounding alone moves a pin by less than this.
const BLOCK_M = 200;

const distance = (metres: number) =>
  metres < 1_000 ? `${Math.round(metres / 100) * 100} m` : `${Math.round(metres / 1_000)} km`;

/** Everything that posting makes public. `accuracyM`: how far off the position can be, if the phone said. */
export function consentLines(accuracyM: number | null | 'not-kept'): string[] {
  const rough =
    accuracyM === 'not-kept'
      ? ['Magora did not keep how exact the location was. If it was rough, the pin can be off by more than that.']
      : (accuracyM ?? 0) > BLOCK_M
        ? [`This phone gave only a rough location, so the pin can be off by about ${distance(accuracyM!)}.`]
        : [];
  return [
    'Post to the map? Your pin is rounded to about a block.',
    ...rough,
    'Also public: every sound Magora picked out, even ones not listed here, the time, any note about them, and your handle if you have one. The recording is not.',
  ];
}

export const POSTED_LINE = 'Thank you. If its clearest sound is unusual for this area, this Listen may not show on the map.';

/** Only once that is known. */
export const DELETED_LINE = 'This Listen is deleted from your account.';

/** After a try to discard it. Also only once it is known. */
export const NOT_DISCARDED_LINE = 'This Listen is posted, so it was not discarded.';

/** Why nothing could be changed, when it is about who is signed in. */
export const ACCOUNT_PROBLEMS = {
  'signed-out': 'You are signed out. Sign in, then try again.',
  'wrong-account': 'This Listen belongs to another account. Sign in with that account to change it.',
  'session-unread': 'We could not check your sign-in. Check your connection, then try again.',
};
