import { createContext, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";

type Draft = [string, Dispatch<SetStateAction<string>>];
const DraftContext = createContext<Draft | null>(null);

/**
 * What's typed in search. The nav's field and the Search page's own field (phones) edit the same text,
 * so moving between them never loses a keystroke.
 */
export function SearchDraftProvider({ children }: { children: ReactNode }) {
  const draft = useState("");
  return <DraftContext.Provider value={draft}>{children}</DraftContext.Provider>;
}

export function useSearchDraft(): Draft {
  const draft = useContext(DraftContext);
  if (!draft) throw new Error("useSearchDraft needs a SearchDraftProvider");
  return draft;
}

/**
 * Whether the URL's query is one typing put there: `written` holds those still on their way, oldest first. What it
 * passed over won't arrive any more. Anything else came from outside, and nothing written before it counts.
 */
export function landed(written: string[], query: string) {
  const at = written.indexOf(query);
  written.splice(0, at === -1 ? written.length : at + 1);
  return at !== -1;
}
