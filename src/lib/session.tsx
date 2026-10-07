import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

const KEY = "krida.session";

export type Me = {
  _id: Id<"profiles">;
  name: string;
  hue: number;
  prefs: {
    audioLang: string;
    subLang?: string;
    sounds: boolean;
    hiddenRows?: string[];
    rowOrder?: string[];
    // Automatic playback. Unset means on.
    skipIntro?: boolean;
    skipRecap?: boolean;
    autoNext?: boolean;
  };
};

type Session = {
  token: string | null;
  me: Me | null | undefined;
  setToken: (token: string | null) => void;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [token, setTokenState] = useState<string | null>(() => localStorage.getItem(KEY));
  const me = useQuery(api.profiles.me, token ? { token } : "skip");
  const signOutMutation = useMutation(api.profiles.signOut);

  const setToken = useCallback((next: string | null) => {
    if (next) localStorage.setItem(KEY, next);
    else localStorage.removeItem(KEY);
    setTokenState(next);
  }, []);

  const signOut = useCallback(async () => {
    const current = token;
    setToken(null);
    if (current) await signOutMutation({ token: current }).catch(() => {});
  }, [token, setToken, signOutMutation]);

  const value = useMemo<Session>(
    () => ({ token, me: token ? (me as Me | null | undefined) : null, setToken, signOut }),
    [token, me, setToken, signOut],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession outside SessionProvider");
  return ctx;
}

/** For screens behind the profile gate: the token is always present there. */
export function useAuthed() {
  const { token, me } = useSession();
  if (!token || !me) throw new Error("useAuthed outside the profile gate");
  return { token, me };
}
