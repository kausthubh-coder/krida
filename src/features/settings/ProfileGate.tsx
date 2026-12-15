import { useLocation, useNavigate } from "react-router";
import { AccountAccess } from "./AccountAccess";
import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { ConvexError } from "convex/values";
import { ArrowRightIcon, ArrowLeftIcon, BackspaceIcon, UserIcon, PencilSimpleIcon, LockSimpleIcon } from "@phosphor-icons/react";
import { QRCodeSVG } from "qrcode.react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useSession } from "../../data/session";
import { deviceLabel, deviceToken, rememberDevice } from "../../data/device";
import { Avatar, Button, cx, IconButton, Spinner } from "../../ui/ui";
import { Wordmark } from "../../ui/wordmark";
import { isPreviewBuild, onProduction, switchBackend } from "../../data/backend";

export function ProfileGate() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const link = ["/invite", "/verify", "/reset"].includes(pathname);
  const [device, setDevice] = useState(deviceToken);
  const [phone, setPhone] = useState(false);
  const account = useQuery(api.accounts.device, device && !link ? { deviceToken: device } : "skip");
  const trusted = account ? device : null;
  const profiles = useQuery(api.profiles.list, trusted ? { deviceToken: trusted } : "skip");
  const forget = useMutation(api.profiles.forgetDevice);
  function saveDevice(value: string | null) {
    rememberDevice(value);
    setDevice(value);
    setPhone(false);
  }
  useEffect(() => {
    if (device && account === null) rememberDevice(null);
  }, [device, account]);
  const signIn = useMutation(api.profiles.signIn);
  const { setToken } = useSession();
  const [notice, setNotice] = useState("");
  const busy = useRef(false);
  const openShared = async (profileId: Id<"profiles">) => {
    if (!trusted) return;
    busy.current = true;
    setNotice("Opening…");
    try {
      const result = await signIn({ profileId, deviceToken: trusted, password: "" });
      if (result.ok) setToken(result.token);
      else setNotice(result.message);
    } catch (err) {
      if (err instanceof ConvexError && err.data.code === "UNTRUSTED") saveDevice(null);
      setNotice(err instanceof ConvexError ? err.data.message : "Couldn’t open this profile. Try again.");
    } finally {
      busy.current = false;
    }
  };
  const [selected, setSelected] = useState<Id<"profiles"> | null>(null);
  const profile = profiles?.find((p) => p._id === selected);
  // A profile with a PIN gets the number pad in a browser that signed in with a password before. Set when the
  // person asks for the password instead, or the pad hands over with a notice of why (no longer trusted, no PIN).
  const [passwordInstead, setPasswordInstead] = useState<{ notice?: string } | null>(null);
  const pick = (id: Id<"profiles"> | null) => {
    setNotice("");
    setSelected(id);
    setPasswordInstead(null);
  };

  return (
    <main className="relative grid min-h-dvh place-items-center overflow-x-clip px-5 py-[max(2rem,var(--inset-top))]">
      <Glow hue={profile?.hue} />
      <div className={cx("relative flex w-full min-w-0 flex-col items-center gap-8 sm:gap-10", profile ? "max-w-md" : "max-w-3xl")}>
        <Wordmark className="text-display" />
        {link || !device || account === null ? (
          phone && !link ? <PhoneSignIn back={() => setPhone(false)} onDevice={saveDevice} /> :
            <AccountAccess key={pathname} onDevice={saveDevice} onPhone={() => setPhone(true)} />
        ) : profiles === undefined ? (
          <Spinner className="text-fg-faint" />
        ) : profile && profile.hasPin && !passwordInstead && trusted ? (
          <PinStep key={profile._id} profile={profile} onBack={() => pick(null)} onPassword={(notice) => setPasswordInstead({ notice })} />
        ) : profile ? (
          <PasswordStep key={profile._id} profile={profile} notice={passwordInstead?.notice} onBack={() => pick(null)} />
        ) : (
          <div className="flex w-full flex-col items-center gap-8">
            <div className="max-w-full text-center">
              <h1 className="text-display font-semibold">Who’s watching?</h1>
              {account?.email && <p className="ph-no-capture mt-2 truncate text-body text-fg-muted">{account.email}</p>}
            </div>
            <ul className="flex flex-wrap justify-center gap-x-2 gap-y-4 sm:gap-8">
              {profiles.map((p, i) => (
                <li key={p._id} className="rise-in" style={{ ["--i" as string]: i }}>
                  {/* Use an outline because the avatar's inline shadow hides a ring. */}
                  <button
                    onClick={() => {
                      if (busy.current) return;
                      if (trusted && !p.hasPin && (p.sharedViewer || p.managed || p.oneTap)) void openShared(p._id);
                      else pick(p._id);
                    }}
                    className="group press flex w-32 flex-col items-center gap-3 rounded-sheet p-2 focus-visible:shadow-none focus-visible:outline-none"
                  >
                    {p.sharedViewer === "guest" ? (
                      <span className="grid size-28 place-items-center rounded-full bg-raised"><UserIcon size="1em" /></span>
                    ) : <Avatar
                      name={p.name}
                      hue={p.hue}
                      size={112}
                      className={cx(
                        "outline-0 outline-offset-4 outline-fg/80 group-hover:outline-2",
                        "group-focus-visible:outline-3 group-focus-visible:outline-fg group-focus-visible:drop-shadow-[0_0_12px_oklch(1_0_0/0.35)]",
                      )}
                    />}
                    <span className="max-w-32 truncate text-subhead text-fg-muted group-hover:text-fg group-focus-visible:text-fg">
                      {trusted && p.hasPin && <LockSimpleIcon aria-hidden className="mr-1 inline" />}{p.name}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap justify-center gap-2">
              {account?.primary && <Button icon={<PencilSimpleIcon />} onClick={() => {
                if (busy.current) return;
                const main = profiles.find(p => p._id === account.primary);
                if (!main) return;
                navigate("/settings/account", { replace: true });
                if (main.hasPin) pick(main._id);
                else void openShared(main._id);
              }}>Manage profiles</Button>}
              {trusted && <Button variant="ghost" onClick={async () => {
                if (busy.current) return;
                try { await forget({ deviceToken: trusted }); saveDevice(null); }
                catch { setNotice("Couldn’t sign out. Try again."); }
              }}>Sign out</Button>}
            </div>
            {notice && <p role="status" className="max-w-[45ch] text-center text-subhead text-fg-muted">{notice}</p>}
            {profiles.length === 0 && (
              <p className="max-w-[40ch] text-center text-body text-fg-muted">
                No profiles are available. Sign out and try another account.
              </p>
            )}
          </div>
        )}
        {isPreviewBuild && <BackendSwitch />}
      </div>
    </main>
  );
}

/** Branch previews only: try the branch with throwaway preview profiles, or with your real account. */
function BackendSwitch() {
  return (
    <div className="flex w-full flex-col items-center gap-3 text-center">
      <div role="radiogroup" aria-label="Which account to use in this preview" className="flex rounded-full bg-surface p-1 shadow-raised">
        {(
          [
            ["preview", "Preview profiles"],
            ["production", "My real account"],
          ] as const
        ).map(([value, label]) => {
          const on = (value === "production") === onProduction;
          return (
            <button
              key={value}
              role="radio"
              aria-checked={on}
              onClick={() => !on && switchBackend(value)}
              className={cx("press h-10 rounded-full px-4 text-body font-medium", on ? "lens text-fg" : "text-fg-muted hover:text-fg")}
            >
              {label}
            </button>
          );
        })}
      </div>
      <p className="max-w-[44ch] text-caption text-fg-faint">
        {onProduction
          ? "This branch, on your real Krida: ratings, Plan to watch and what you watch are saved for real. If the branch changes the backend, use preview profiles."
          : "This branch, with its own throwaway profiles and data. Switch to try it on your real account."}
      </p>
    </div>
  );
}

type GateProfile = { _id: Id<"profiles">; name: string; hue: number; managed?: boolean };

function PhoneSignIn({ onDevice, back }: { onDevice: (device: string) => void; back: () => void }) {
  const begin = useMutation(api.profiles.beginDeviceLogin);
  const finish = useMutation(api.profiles.finishTvLogin);
  const { setToken } = useSession();
  const [request, setRequest] = useState<{ code: string; proof: string } | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const status = useQuery(api.profiles.tvLoginStatus, request ? { code: request.code } : "skip");
  const redeeming = useRef(false);

  useEffect(() => {
    let closed = false;
    const pending = begin({ desktop: true, accountOnly: true });
    void pending.then(result => {
      if (closed) return;
      if (result) setRequest(result);
      else setError("No code available. Try again in a few minutes.");
    }).catch(() => { if (!closed) setError("Couldn’t get a code. Try again."); });
    return () => {
      closed = true;
      void pending.then(result => result && finish({ ...result, cancel: true })).catch(() => {});
    };
  }, [begin, finish, attempt]);

  useEffect(() => {
    if (status !== "approved" || !request || redeeming.current) return;
    redeeming.current = true;
    void finish({ ...request, deviceToken: deviceToken() ?? undefined }).then(result => {
      if (!result) return setError("This code has expired.");
      onDevice(result.deviceToken);
      if (result.token) setToken(result.token);
    }).catch(() => setError("Couldn’t sign in. Get a new code."))
      .finally(() => { redeeming.current = false; });
  }, [status, request, finish, setToken, onDevice]);

  return (
    <div className="flex flex-col items-center gap-5 text-center">
      <h1 className="max-w-full break-words text-title font-semibold">Sign in with phone</h1>
      {error || status === "expired" ? <>
        <p role="status">{error || "This code has expired."}</p>
        <Button onClick={() => { setRequest(null); setError(""); setAttempt(n => n + 1); }}>Get a new code</Button>
      </> : request ? <>
        <QRCodeSVG value={location.origin + "/tv-login?code=" + request.code} size={220} marginSize={4}
          className="rounded-control" title="Scan to sign in" level="M" />
        <strong className="font-mono text-title tracking-widest">{request.code.slice(0, 6).toUpperCase()}</strong>
        <p className="max-w-[34ch] text-body text-fg-muted">Scan with your phone camera. Check that the codes match, then approve on your phone.</p>
      </> : <Spinner />}
      <Button variant="ghost" disabled={status === "approved"} onClick={back}>Use password</Button>
    </div>
  );
}

function PasswordStep({ profile, notice, onBack }: { profile: GateProfile; notice?: string; onBack: () => void }) {
  const { setToken } = useSession();
  const signIn = useMutation(api.profiles.signIn);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(notice ?? null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!password) {
      setError("Enter your password");
      input.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await signIn({ profileId: profile._id, password, deviceToken: deviceToken() ?? undefined, label: deviceLabel() });
      if (result.ok) {
        // Older backends don't send one; keep what this browser has.
        if (result.deviceToken) rememberDevice(result.deviceToken);
        setToken(result.token);
      } else {
        setError(result.message);
        setPassword("");
        input.current?.focus();
      }
    } catch (err) {
      setError(err instanceof ConvexError ? (err.data as { message: string }).message : "Couldn't sign in. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="rise-in flex w-full flex-col items-center gap-6">
      <div className="flex flex-col items-center gap-3">
        <Avatar name={profile.name} hue={profile.hue} size={96} />
        <h1 className="text-title font-semibold">{profile.name}</h1>
      </div>
      <div className="flex w-full max-w-xs flex-col gap-2">
        <label htmlFor="password" className="sr-only">
          Password
        </label>
        <div className="flex items-center gap-2">
          <input
            ref={input}
            id="password"
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Password"
            aria-invalid={!!error}
            aria-describedby="password-error"
            // The same field as Search's and Settings': it's focused on arrival, so focus lights its fill and edge
            // rather than drawing a ring. A wrong password turns the edge red until you type again.
            className={cx(
              "h-12 min-w-0 flex-1 rounded-full fill-quiet bg-white/6 px-5 text-subhead text-fg ring-1 ring-inset placeholder:text-fg-faint",
              "outline-2 outline-transparent hover:bg-white/8 focus:bg-white/8",
              error ? "ring-danger/70" : "ring-line focus:ring-white/25",
            )}
          />
          <IconButton
            type="submit"
            label="Sign in"
            size="lg"
            className="bg-accent text-on-accent hover:bg-accent-hover"
            aria-busy={busy || undefined}
          >
            {busy ? <Spinner /> : <ArrowRightIcon weight="bold" />}
          </IconButton>
        </div>
        <p id="password-error" role="alert" className="h-5 px-5 text-body text-danger">
          {error}
        </p>
      </div>
      <Button type="button" variant="ghost" icon={<ArrowLeftIcon />} onClick={onBack}>
        Switch profile
      </Button>
    </form>
  );
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "back", "0", "delete"] as const;

/**
 * A 4-digit PIN on a number pad, with keyboard controls: the arrows move between keys, OK presses one, and the
 * remote's (or a keyboard's) digit keys type. It signs in on the fourth digit; a wrong PIN shakes the dots.
 */
function PinStep({ profile, onBack, onPassword }: { profile: GateProfile; onBack: () => void; onPassword: (notice?: string) => void }) {
  const { setToken } = useSession();
  const signIn = useMutation(api.profiles.signInWithPin);
  const [digits, setDigits] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Bumped on each wrong PIN, so the shake plays again.
  const [shakes, setShakes] = useState(0);
  const [busy, setBusy] = useState(false);
  // Read by the key handler between renders: two digits in one frame must both count.
  const typed = useRef("");
  const checking = useRef(false);
  const firstKey = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    firstKey.current?.focus();
  }, []);

  const set = (next: string) => {
    typed.current = next;
    setDigits(next);
  };

  const submit = async (pin: string) => {
    const device = deviceToken();
    if (!device) return onPassword();
    checking.current = true;
    setBusy(true);
    try {
      const result = await signIn({ profileId: profile._id, pin, deviceToken: device });
      if (result.ok) return setToken(result.token);
      setError(result.message);
      setShakes((n) => n + 1);
    } catch (err) {
      const data = err instanceof ConvexError ? (err.data as { code: string; message: string }) : null;
      if (data?.code === "UNTRUSTED") rememberDevice(null);
      if (data?.code === "UNTRUSTED" || data?.code === "NO_PIN") return onPassword(data.message);
      setError(data?.message ?? "Couldn't sign in. Try again.");
      setShakes((n) => n + 1);
    } finally {
      checking.current = false;
      setBusy(false);
    }
    set("");
  };

  const press = (key: (typeof KEYS)[number]) => {
    if (key === "back") return onBack();
    if (checking.current) return;
    if (key === "delete") return set(typed.current.slice(0, -1));
    if (typed.current.length >= 4) return;
    const next = typed.current + key;
    set(next);
    setError(null);
    if (next.length === 4) void submit(next);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) press(e.key as (typeof KEYS)[number]);
      else if (e.key === "Backspace") press("delete");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="rise-in flex w-full flex-col items-center gap-8 sm:flex-row sm:justify-center sm:gap-14">
      <div className="flex flex-col items-center gap-5">
        <div className="flex flex-col items-center gap-3">
          <Avatar name={profile.name} hue={profile.hue} size={96} />
          <h1 className="text-title font-semibold">{profile.name}</h1>
        </div>
        <div key={shakes} aria-hidden className={cx("flex gap-4", shakes > 0 && "shake")}>
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className={cx(
                "size-3.5 rounded-full transition-colors duration-100",
                i < digits.length ? "bg-fg" : error ? "ring-2 ring-danger/70 ring-inset" : "ring-2 ring-fg-faint ring-inset",
              )}
            />
          ))}
        </div>
        <p role="alert" className="min-h-5 max-w-[26ch] text-center text-body text-danger">
          {error ?? <span className="text-fg-faint">{busy ? "Signing in…" : "Enter your PIN"}</span>}
        </p>
        {!profile.managed && <Button type="button" variant="ghost" onClick={() => onPassword()}>
          Use password
        </Button>}
      </div>
      <div role="group" aria-label="PIN pad" aria-busy={busy || undefined} className="ph-no-capture grid grid-cols-3 gap-3">
        {KEYS.map((key) => (
          <button
            key={key}
            ref={key === "1" ? firstKey : undefined}
            type="button"
            onClick={() => press(key)}
            aria-label={key === "back" ? "Switch profile" : key === "delete" ? "Delete" : undefined}
            className={cx(
              "press grid size-16 place-items-center rounded-full",
              key === "back" || key === "delete"
                ? "fill-hover text-[24px] text-fg-muted hover:bg-white/8 hover:text-fg"
                : "fill-quiet bg-white/6 font-display text-title font-medium text-fg tabular-nums",
            )}
          >
            {key === "back" ? <ArrowLeftIcon /> : key === "delete" ? <BackspaceIcon /> : key}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A soft wash of light behind the gate: neutral until a profile is chosen, then that profile's color. */
function Glow({ hue }: { hue?: number }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 transition-[background] duration-500"
      style={{
        background: `radial-gradient(60% 50% at 50% 0%, ${hue === undefined ? "oklch(0.4 0.01 60 / 0.3)" : `oklch(0.4 0.08 ${hue} / 0.35)`}, transparent 70%)`,
      }}
    />
  );
}
