import { useEffect } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "./session";

// What someone looked for, which Claude's picks for the account's other profiles read (convex/interests.ts). The server
// decides whose to keep. Nothing on screen depends on it, so a failure is only a missing hint.

// Shorter than this is still typing.
const SETTLED_MS = 1500;

/** Notes a title page being opened, once per title. */
export function useNoteOpened({ id, type, name }: { id: string; type: "movie" | "series"; name: string }) {
  const { token } = useAuthed();
  const note = useMutation(api.interests.note);
  useEffect(() => {
    void note({ token, opened: { id, type, name } }).catch(() => {});
    // The name can fill in after the page opens; that isn't opening it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, type, token, note]);
}

/** Notes a search that found something, once it stays put. */
export function useNoteSearched(query: string) {
  const { token } = useAuthed();
  const note = useMutation(api.interests.note);
  useEffect(() => {
    if (!query) return;
    const t = setTimeout(() => void note({ token, searched: query }).catch(() => {}), SETTLED_MS);
    return () => clearTimeout(t);
  }, [query, token, note]);
}
