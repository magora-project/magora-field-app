// The Listen tab can still show a take that the Journal has posted. This tells it.

/** `maybe-posted`: a post got no answer, so it may be public. */
export type PostNews = 'posted' | 'maybe-posted';
type Listener = (id: string, news: PostNews) => void;

const listeners = new Set<Listener>();

export function tellPostNews(id: string, news: PostNews): void {
  listeners.forEach((listener) => listener(id, news));
}

/** Returns what stops it. */
export function onPostNews(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
