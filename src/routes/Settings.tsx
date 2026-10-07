import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { ArrowDownIcon, ArrowUpIcon, EyeIcon, EyeSlashIcon, SignOutIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed, useSession } from "../lib/session";
import { LANGUAGE_CHOICES } from "../lib/format";
import { errorMessage } from "../lib/play";
import { Avatar, Button, cx, IconButton, Spinner, Toggle } from "../components/ui";
import { allRowsInOrder } from "../lib/homeRows";
import { simklRedirectUri } from "./ConnectSimkl";
import { StarterSheet } from "../components/taste";

const HUES: { hue: number; name: string }[] = [
  { hue: 28, name: "Orange" },
  { hue: 60, name: "Amber" },
  { hue: 145, name: "Green" },
  { hue: 205, name: "Teal" },
  { hue: 255, name: "Blue" },
  { hue: 300, name: "Violet" },
  { hue: 340, name: "Pink" },
];

const AUTO_SETTINGS = [
  { key: "skipIntro", label: "Skip intros", hint: "Jumps past opening titles, with a moment to undo." },
  { key: "skipRecap", label: "Skip recaps", hint: "Jumps past “Previously on…”." },
  { key: "autoNext", label: "Play next episode", hint: "Starts the next one 10 seconds into the credits." },
] as const;

export function Settings() {
  const { token, me } = useAuthed();
  const { signOut } = useSession();
  const update = useMutation(api.profiles.update);
  // Back from Simkl: land on the connection, not the top of the page.
  useEffect(() => {
    if (location.hash !== "#connections") return;
    const t = setTimeout(() => document.getElementById("connections")?.scrollIntoView({ block: "start" }), 50);
    return () => clearTimeout(t);
  }, []);

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-12 px-4 pt-20 pb-16 md:pt-24">
      <div className="flex items-center gap-4">
        <Avatar name={me.name} hue={me.hue} size={64} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-display font-semibold">{me.name}</h1>
          <p className="text-body text-fg-muted">Your profile, taste, playback and home screen</p>
        </div>
      </div>

      <Section title="Profile">
        <NameField key={me.name} />
        <Field label="Color">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Profile color">
            {HUES.map(({ hue: h, name }) => (
              <button
                key={h}
                role="radio"
                aria-checked={me.hue === h}
                aria-label={name}
                onClick={() => void update({ token, hue: h })}
                className={cx(
                  "press size-9 rounded-full ring-offset-2 ring-offset-page",
                  me.hue === h ? "ring-2 ring-fg" : "hover:ring-2 hover:ring-fg-faint",
                )}
                style={{ background: `linear-gradient(140deg in oklch, oklch(0.72 0.13 ${h}), oklch(0.5 0.14 ${h + 30}))` }}
              />
            ))}
          </div>
        </Field>
      </Section>

      <Section id="connections" title="Your taste">
        <SimklConnection />
        <Ratings />
      </Section>

      <Section title="Playback">
        <Field label="Audio language" htmlFor="audioLang" hint="Picked automatically when a file has it.">
          <Select
            id="audioLang"
            value={me.prefs.audioLang}
            onChange={(v) => void update({ token, prefs: { ...me.prefs, audioLang: v } })}
            options={LANGUAGE_CHOICES.map((l) => ({ value: l.code, label: l.name }))}
          />
        </Field>
        <Field label="Subtitles" htmlFor="subLang" hint="Turned on automatically in this language.">
          <Select
            id="subLang"
            value={me.prefs.subLang ?? ""}
            onChange={(v) => void update({ token, prefs: { ...me.prefs, subLang: v || undefined } })}
            options={[{ value: "", label: "Off" }, ...LANGUAGE_CHOICES.map((l) => ({ value: l.code, label: l.name }))]}
          />
        </Field>
        {AUTO_SETTINGS.map(({ key, label, hint }) => (
          <label key={key} className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
            <span>
              <span className="block text-body font-medium">{label}</span>
              <span className="block text-body text-fg-muted">{hint}</span>
            </span>
            <Toggle
              checked={me.prefs[key] !== false}
              onChange={(on) => void update({ token, prefs: { ...me.prefs, [key]: on } })}
            />
          </label>
        ))}
        <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
          <span>
            <span className="block text-body font-medium">Sounds</span>
            <span className="block text-body text-fg-muted">Quiet cues for invites, people joining, messages and Up next. Never during playback controls.</span>
          </span>
          <Toggle
            checked={me.prefs.sounds}
            onChange={(sounds) => void update({ token, prefs: { ...me.prefs, sounds } })}
          />
        </label>
      </Section>

      <Section title="Home rows">
        <HomeRows />
      </Section>

      <Section title="Password">
        <PasswordForm />
      </Section>

      <div>
        <Button variant="danger" icon={<SignOutIcon />} onClick={() => void signOut()}>
          Sign out of {me.name}
        </Button>
      </div>
    </main>
  );
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function ago(at: number) {
  const minutes = Math.round((Date.now() - at) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** This profile's Simkl account: connect, see what came in, keep it in sync, or let it go. */
function SimklConnection() {
  const { token } = useAuthed();
  const status = useQuery(api.simkl.status, { token });
  const start = useMutation(api.simkl.start);
  const syncNow = useMutation(api.simkl.syncNow);
  const setWriteBack = useMutation(api.simkl.setWriteBack);
  const disconnect = useMutation(api.simkl.disconnect);
  const [connecting, setConnecting] = useState(false);

  const connect = async () => {
    setConnecting(true);
    try {
      window.location.assign(await start({ token, redirectUri: simklRedirectUri() }));
    } catch (err) {
      setConnecting(false);
      toast.error(errorMessage(err, "Couldn’t start connecting Simkl. Try again."));
    }
  };

  if (status === undefined)
    return (
      <div className="grid h-24 place-items-center">
        <Spinner className="text-fg-faint" />
      </div>
    );

  if (status === null)
    return (
      <div className="flex flex-col items-start gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-body font-medium">Simkl</p>
          <p className="max-w-[56ch] text-body text-fg-muted">
            Brings in what you’ve watched, rated and plan to watch. Your picks start from your real taste, and your Simkl
            watchlist shows up in My list.
          </p>
        </div>
        <Button variant="primary" loading={connecting} onClick={() => void connect()}>
          Connect Simkl
        </Button>
      </div>
    );

  const waiting = status.waiting > 0 ? ` · ${count(status.waiting, "change", "changes")} to send` : "";
  const state = status.syncing
    ? status.imported
      ? "Syncing…"
      : "Importing your library…"
    : status.pausedUntil && status.pausedUntil > Date.now()
      ? `Simkl asked for a pause until ${new Date(status.pausedUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}${waiting}`
      : status.overBudget
        ? `Synced enough for today; picks up again tomorrow${waiting}`
        : status.lastSyncAt
          ? `In sync, checked ${ago(status.lastSyncAt)}${waiting}`
          : "Waiting to import";
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="text-body font-medium">
            Simkl{status.account ? <span className="font-normal text-fg-muted"> · {status.account.name}</span> : null}
          </p>
          <p className="flex items-center gap-2 text-body text-fg-muted" aria-live="polite">
            {status.syncing && <Spinner className="size-4 text-fg-faint" />}
            {state}
          </p>
          {status.titles > 0 && (
            <p className="text-body text-fg-faint tabular-nums">
              {[
                count(status.watched, "watched", "watched"),
                count(status.rated, "rated", "rated"),
                count(status.planned, "on your watchlist", "on your watchlist"),
              ].join(" · ")}
            </p>
          )}
          {status.lastError && <p className="text-body text-danger">{status.lastError}</p>}
        </div>
        {status.needsReconnect ? (
          <Button variant="primary" loading={connecting} onClick={() => void connect()}>
            Connect again
          </Button>
        ) : (
          <Button loading={status.syncing} onClick={() => void syncNow({ token })}>
            Sync now
          </Button>
        )}
      </div>
      <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
        <span>
          <span className="block text-body font-medium">Keep Simkl up to date</span>
          <span className="block text-body text-fg-muted">
            {status.canWrite
              ? "What you finish here is marked watched, and My list and your Simkl watchlist stay the same. Changes from Simkl come in whenever you open Krida."
              : "Simkl only allowed reading. Connect again to let Krida update it."}
          </span>
        </span>
        <Toggle
          checked={status.writeBack && status.canWrite}
          onChange={(writeBack) => void setWriteBack({ token, writeBack })}
        />
      </label>
      <div>
        <Button
          variant="ghost"
          className="-ml-3"
          onClick={async () => {
            await disconnect({ token });
            toast("Simkl disconnected. Your Simkl account still has everything.");
          }}
        >
          Disconnect Simkl
        </Button>
      </div>
    </div>
  );
}

/** Which rows Home shows for this profile, and in what order. */
function HomeRows() {
  const { token, me } = useAuthed();
  const home = useQuery(api.catalogs.home, { token });
  const update = useMutation(api.profiles.update);
  const [all, setAll] = useState(false);
  if (!home)
    return (
      <div className="grid h-24 place-items-center">
        <Spinner className="text-fg-faint" />
      </div>
    );
  const rows = allRowsInOrder(
    [
      { key: "continue", title: "Continue watching" },
      { key: "mylist", title: "My list" },
      ...home.rows.map((r) => ({ key: r.key, title: r.title })),
      ...home.friends.map((r) => ({ key: r.key, title: r.title })),
    ],
    home.order,
  );
  const hidden = new Set(home.hidden);
  const save = (patch: { hiddenRows?: string[]; rowOrder?: string[] }) =>
    void update({ token, prefs: { ...me.prefs, ...patch } });
  const move = (i: number, by: number) => {
    const keys = rows.map((r) => r.key);
    const [k] = keys.splice(i, 1);
    keys.splice(i + by, 0, k);
    save({ rowOrder: keys });
  };
  const FOLD = 8;
  const visible = all ? rows : rows.slice(0, FOLD);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-body text-fg-muted">
        Picks and “Because you watched” update as you watch. Hidden rows stay hidden; new rows appear at the end.
      </p>
      <ul className="-mx-2 flex flex-col">
        {visible.map((r, i) => {
          const off = hidden.has(r.key);
          return (
            <li key={r.key} className="flex min-h-12 items-center gap-1 rounded-control px-2 hover:bg-white/4">
              <span className={cx("min-w-0 flex-1 truncate text-body", off ? "text-fg-faint line-through decoration-fg-faint/60" : "text-fg")}>
                {r.title}
              </span>
              <IconButton size="sm" label={`Move ${r.title} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUpIcon />
              </IconButton>
              <IconButton size="sm" label={`Move ${r.title} down`} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>
                <ArrowDownIcon />
              </IconButton>
              <IconButton
                size="sm"
                label={off ? `Show ${r.title}` : `Hide ${r.title}`}
                aria-pressed={off}
                onClick={() => save({ hiddenRows: off ? home.hidden.filter((k) => k !== r.key) : [...home.hidden, r.key] })}
              >
                {off ? <EyeSlashIcon /> : <EyeIcon />}
              </IconButton>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        {rows.length > FOLD && (
          <Button variant="ghost" className="-ml-3" onClick={() => setAll((a) => !a)}>
            {all ? "Show fewer" : `Show all ${rows.length} rows`}
          </Button>
        )}
        {(home.hidden.length > 0 || home.order.length > 0) && (
          <Button variant="ghost" className={cx(rows.length <= FOLD && "-ml-3")} onClick={() => save({ hiddenRows: [], rowOrder: [] })}>
            Reset to the default rows
          </Button>
        )}
      </div>
    </div>
  );
}

/** Your own ratings: how many, and a way to rate more. */
function Ratings() {
  const { token } = useAuthed();
  const summary = useQuery(api.feedback.summary, { token });
  const [open, setOpen] = useState(false);
  const total = summary ? summary.love + summary.up + summary.down : 0;
  const parts = summary
    ? [
        summary.love && `${summary.love} loved`,
        summary.up && `${summary.up} liked`,
        summary.down && `${summary.down} not for you`,
        summary.onSimkl && `${summary.onSimkl} rated on Simkl`,
      ].filter(Boolean)
    : [];
  return (
    <div className="flex items-start gap-4 border-t border-line pt-6">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-body font-medium">Your ratings</p>
        <p className="text-body text-fg-muted tabular-nums">
          {summary === undefined
            ? "\u00a0"
            : parts.length === 0
              ? "Rate titles you’ve seen and your picks lean toward them. Use the thumbs on any title page."
              : parts.join(" · ")}
        </p>
        <p className="text-body text-fg-faint">
          Thumbs and Simkl ratings are the same rating: 9–10 is Love, 6–8 Like, 1–4 Not for me. Thumbs on titles
          you’ve watched are sent to Simkl.
        </p>
      </div>
      <Button onClick={() => setOpen(true)}>{total === 0 && !summary?.onSimkl ? "Rate a few" : "Rate more"}</Button>
      <StarterSheet open={open} onClose={() => setOpen(false)} />
    </div>
  );
}

function Section({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="flex scroll-mt-24 flex-col gap-4">
      <h2 className="text-caption font-semibold tracking-[0.08em] text-fg-faint uppercase">{title}</h2>
      <div className="flex flex-col gap-6 rounded-sheet bg-surface p-6 shadow-raised">{children}</div>
    </section>
  );
}

function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={htmlFor} className="text-body font-medium">
        {label}
      </label>
      {children}
      {/* Fields that can fail keep their error line reserved, so nothing below jumps. */}
      {(hint || error !== undefined) && (
        <p className={cx("min-h-5 text-body", error ? "text-danger" : "text-fg-faint")}>{error || hint}</p>
      )}
    </div>
  );
}

const inputClass =
  "h-12 w-full rounded-control bg-white/6 px-4 text-subhead text-fg placeholder:text-fg-faint outline-none ring-1 ring-line ring-inset focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

function NameField() {
  const { token, me } = useAuthed();
  const update = useMutation(api.profiles.update);
  const [name, setName] = useState(me.name);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = name.trim() !== me.name;
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!dirty) return;
        setSaving(true);
        try {
          await update({ token, name });
          setError(null);
        } catch (err) {
          setError(errorMessage(err, "Couldn't save the name"));
        } finally {
          setSaving(false);
        }
      }}
    >
      <Field label="Name" htmlFor="name" error={error ?? undefined}>
        <div className="flex gap-2">
          <input
            id="name"
            value={name}
            maxLength={24}
            autoComplete="nickname"
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
          />
          {dirty && (
            <Button type="submit" variant="primary" className="h-12" loading={saving}>
              Save
            </Button>
          )}
        </div>
      </Field>
    </form>
  );
}

function PasswordForm() {
  const { token } = useAuthed();
  const change = useMutation(api.profiles.changePassword);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [errors, setErrors] = useState<{ current?: string; next?: string }>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setErrors({});
  }, [current, next]);

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!current) return setErrors({ current: "Enter your current password" });
        if (next.length < 6) return setErrors({ next: "Use at least 6 characters" });
        setSaving(true);
        try {
          const result = await change({ token, current, next });
          if (result.ok) {
            setCurrent("");
            setNext("");
            toast("Password changed. Other devices were signed out.");
          } else setErrors({ [result.field]: result.message });
        } finally {
          setSaving(false);
        }
      }}
    >
      <input type="text" autoComplete="username" className="hidden" readOnly value="" aria-hidden tabIndex={-1} />
      <Field label="Current password" htmlFor="current" error={errors.current ?? null}>
        <input
          id="current"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          className={inputClass}
        />
      </Field>
      <Field label="New password" htmlFor="next" error={errors.next ?? null}>
        <input
          id="next"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          className={inputClass}
        />
      </Field>
      <div>
        <Button type="submit" loading={saving}>
          Change password
        </Button>
      </div>
    </form>
  );
}

function Select({
  id,
  value,
  onChange,
  options,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={cx(inputClass, "appearance-auto")}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
