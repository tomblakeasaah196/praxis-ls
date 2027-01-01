/**
 * The server accepted a write: said once, by the API client, to whoever keeps a
 * copy of what was read before it.
 *
 * In its own file because the API client says it and the query cache, which
 * imports the API client, listens.
 */
type Listener = (path: string) => void;
const listeners = new Set<Listener>();

export function noteWrite(path: string): void {
  listeners.forEach((listen) => listen(path));
}

/** Returns the way to stop listening. */
export function onWrite(listen: Listener): () => void {
  listeners.add(listen);
  return () => void listeners.delete(listen);
}

/**
 * Sent with POST or PUT, and nothing a list shows has changed: a chat marked as
 * read, a message kept while it is typed, an estimate, a question to the
 * assistant. Left out because they come every few seconds.
 */
const CHANGES_NO_LIST =
  /\/(preview|views)$|^\/tenant\/(smartcomm\/channels\/[^/]+\/(read|draft)|portal\/chat\/read|notifications\/([^/]+\/)?read(-all)?|mail\/(drafts|assist)|help)(\/|$)/;

export const changesLists = (path: string): boolean => !CHANGES_NO_LIST.test(path.split("?")[0]);
