// The Listen tab and the Journal can show the same Listen, and each can post or discard it. Each
// tells the other what came of that, so that neither calls a public Listen private, or offers
// one that is gone.

/**
 * - `maybe-posted`: a post got no answer, so it may be public.
 * - `deleted`: it is known to be deleted from the account.
 */
export type PostNews = 'posted' | 'maybe-posted' | 'deleted';
type Teller = 'listen' | 'journal';
type Hear = (id: string, news: PostNews) => void;

const hearers = new Map<Teller, Set<Hear>>([
  ['listen', new Set()],
  ['journal', new Set()],
]);

export function tellPostNews(from: Teller, id: string, news: PostNews): void {
  hearers.get(from)!.forEach((hear) => hear(id, news));
}

/** News that `from` tells. Returns what stops it. */
export function onPostNews(from: Teller, hear: Hear): () => void {
  hearers.get(from)!.add(hear);
  return () => void hearers.get(from)!.delete(hear);
}
