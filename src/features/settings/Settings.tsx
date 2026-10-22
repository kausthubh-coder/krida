import { useEffect } from "react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { ExportIcon, SignOutIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import { useAuthed, useSession } from "../../data/session";
import { useUpdateProfile } from "../../data/profile";
import { LANGUAGE_CHOICES } from "../../ui/format";
import { Avatar, Button, cx } from "../../ui/ui";
import { useSolidSurfaces } from "../../ui/surfaces";
import { toggleFullscreen, useFullscreen } from "../../ui/fullscreen";
import { useInstall } from "../../ui/install";
import { Field, Section, Select, Switch } from "./settingsParts";
import { NameField, PasswordForm } from "./profileFields";
import { SimklConnection } from "./simklSettings";
import { Ratings } from "./ratingsSettings";
import { HomeRows } from "./homeRowsSettings";
import { can } from "../../platform/can";

const HUES: { hue: number; name: string }[] = [
  { hue: 28, name: "Orange" },
  { hue: 60, name: "Amber" },
  { hue: 145, name: "Green" },
  { hue: 205, name: "Teal" },
  { hue: 255, name: "Blue" },
  { hue: 300, name: "Violet" },
  { hue: 340, name: "Pink" },
];

/** Krida on the home screen, opening full screen like an app. Gone once it's installed, or where it can't be. */
function InstallApp() {
  const { state, install } = useInstall();
  if (state === "installed" || state === "unavailable") return null;
  return (
    <div className="flex min-h-12 items-center justify-between gap-4">
      <span>
        <span className="block text-body font-medium">Install Krida</span>
        <span className="block text-body text-fg-muted">
          {state === "ios" ? (
            <>
              In Safari, tap Share <ExportIcon aria-label="(the square with an arrow)" className="inline -translate-y-px" />, then
              Add to Home Screen. Krida opens full screen, like an app.
            </>
          ) : (
            "On your home screen, opening full screen like an app."
          )}
        </span>
      </span>
      {state === "prompt" && (
        <Button variant="primary" onClick={() => void install()}>
          Install
        </Button>
      )}
    </div>
  );
}

const AUTO_SETTINGS = [
  { key: "skipIntro", label: "Skip intros", hint: "Jumps past opening titles, with a moment to undo." },
  { key: "skipRecap", label: "Skip recaps", hint: "Jumps past “Previously on…”." },
  { key: "autoNext", label: "Play next episode", hint: "Starts the next one 10 seconds into the credits." },
] as const;

export function SettingsPage() {
  const { token, me } = useAuthed();
  const { signOut } = useSession();
  const update = useUpdateProfile();
  const [solid, setSolid] = useSolidSurfaces();
  const fullscreen = useFullscreen();
  const others = (useQuery(api.profiles.list) ?? []).filter((p) => !p.temporary && p._id !== me._id);
  const friend = others.length === 1 ? others[0].name : "Others";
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
          <h1 className="truncate font-display text-display font-semibold md:text-hero">{me.name}</h1>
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

      <Section title="Privacy">
        <Switch
          label="Private mode"
          hint={`${friend} won’t see what you watch while it’s on: not on their Home, not under the party button. Parties you start still reach them.`}
          checked={!!me.prefs.private}
          onChange={(on) => void update({ token, prefsPatch: { private: on } })}
        />
      </Section>

      <Section title="Playback">
        <Field label="Audio language" htmlFor="audioLang" hint="Picked automatically when a file has it.">
          <Select
            id="audioLang"
            value={me.prefs.audioLang}
            onChange={(v) => void update({ token, prefsPatch: { audioLang: v } })}
            options={LANGUAGE_CHOICES.map((l) => ({ value: l.code, label: l.name }))}
          />
        </Field>
        <Field label="Subtitles" htmlFor="subLang" hint="Turned on automatically in this language.">
          <Select
            id="subLang"
            value={me.prefs.subLang ?? ""}
            onChange={(v) => void update({ token, prefsPatch: { subLang: v || null } })}
            options={[{ value: "", label: "Off" }, ...LANGUAGE_CHOICES.map((l) => ({ value: l.code, label: l.name }))]}
          />
        </Field>
        {AUTO_SETTINGS.map(({ key, label, hint }) => (
          <Switch
            key={key}
            label={label}
            hint={hint}
            checked={me.prefs[key] !== false}
            onChange={(on) => void update({ token, prefsPatch: { [key]: on } })}
          />
        ))}
        <Switch
          label="Sounds"
          hint="Quiet cues for invites, people joining, messages and Up next. Never during playback controls."
          checked={me.prefs.sounds}
          onChange={(sounds) => void update({ token, prefsPatch: { sounds } })}
        />
      </Section>

      <Section title="Display">
        <InstallApp />
        <Switch
          label="Play trailers on Home"
          hint="Muted, behind the banner and on a poster you rest on."
          checked={me.prefs.trailers !== false}
          onChange={(trailers) => void update({ token, prefsPatch: { trailers } })}
        />
        {/* Kept on this device, not the profile: it's about the screen and the machine. */}
        <Switch
          label="Solid surfaces"
          hint="Glass becomes solid, for easier reading and a lighter load on older machines. Just on this device."
          checked={solid}
          onChange={setSolid}
        />
        {can.fullscreen() && (
          <Switch
            label="Full screen"
            hint="Krida fills the screen, without the browser's bars, on every page. Press F to switch it, Esc to leave."
            checked={fullscreen}
            onChange={() => toggleFullscreen()}
          />
        )}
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
