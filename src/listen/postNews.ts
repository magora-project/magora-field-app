// The Listen tab and the Journal can show the same Listen, and each can post it. Each tells
// the other what came of a post, so that neither calls a public Listen private.

/** `maybe-posted`: a post got no answer, so it may be public. */
export type PostNews = 'posted' | 'maybe-posted';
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
