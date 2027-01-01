import { Link, Navigate, useParams } from "react-router";
import { useQuery } from "convex-helpers/react/cache/hooks";
import {
  CaretLeftIcon,
  CaretRightIcon,
  DesktopIcon,
  DeviceMobileIcon,
  DownloadSimpleIcon,
  ExportIcon,
  EyeSlashIcon,
  FilmStripIcon,
  HeartIcon,
  HouseIcon,
  LockIcon,
  MonitorIcon,
  NumpadIcon,
  SignOutIcon,
  TelevisionSimpleIcon,
  UserIcon,
} from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import { useAuthed, useSession } from "../../data/session";
import { useUpdateProfile } from "../../data/profile";
import { LANGUAGE_CHOICES } from "../../ui/format";
import { Avatar, Button, cx } from "../../ui/ui";
import { useMedia } from "../../ui/media";
import { useBubbleGlass } from "../../ui/surfaces";
import { canFullscreen, toggleFullscreen, useFullscreen } from "../../ui/fullscreen";
import { useInstall } from "../../ui/install";
import { useAppUpdate } from "../../ui/appUpdate";
import { useOpenFullscreen } from "../../data/desktop";
import { Group, SelectRow, Switch } from "./settingsParts";
import { NameField, PinForm, ProfileColour } from "./profileFields";
import { AccountSection } from "./Account";
import { PublicPage } from "./publicPage";
import { SimklConnection } from "./simklSettings";
import { Ratings } from "./ratingsSettings";
import { HomeRows } from "./homeRowsSettings";
import { AppSettings } from "./appSettings";
import { Downloads } from "./downloadsSettings";
import { useDownloadCount } from "../downloads";


/** Krida on the home screen, opening full screen like an app. Gone once it's installed, or where it can't be. */
function InstallApp() {
  const { state, install } = useInstall();
  if (state === "installed" || state === "unavailable") return null;
  return (
    <div className="flex min-h-12 items-center justify-between gap-4">
      <span>
        <span className="block text-body font-medium">Install Krida</span>
        <span className="block text-body text-fg-faint">
          {state === "ios" ? (
            <>
              In Safari, tap Share <ExportIcon aria-label="(the square with an arrow)" className="inline -translate-y-px" />, then
              Add to Home Screen.
            </>
          ) : (
            "Open Krida from your home screen."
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
  { key: "skipIntro", label: "Skip intros", hint: undefined },
  { key: "skipRecap", label: "Skip recaps", hint: undefined },
  { key: "autoNext", label: "Play next episode", hint: "Starts 10 seconds into the credits." },
] as const;

function ProfileSection() {
  const { token, me } = useAuthed();
  const update = useUpdateProfile();
  return (
    <Group>
      {!me.sharedViewer && <NameField key={me.name} />}
      <ProfileColour hue={me.hue} onChange={hue => void update({ token, hue })} />
    </Group>
  );
}

function PlaybackSection() {
  const { token, me } = useAuthed();
  const update = useUpdateProfile();
  return (
    <Group flat>
      <SelectRow
        id="audioLang"
        label="Audio language"
        value={me.prefs.audioLang}
        onChange={(v) => void update({ token, prefsPatch: { audioLang: v } })}
        options={LANGUAGE_CHOICES.map((l) => ({ value: l.code, label: l.name }))}
      />
      <SelectRow
        id="subLang"
        label="Subtitles"
        value={me.prefs.subLang ?? ""}
        onChange={(v) => void update({ token, prefsPatch: { subLang: v || null } })}
        options={[{ value: "", label: "Off" }, ...LANGUAGE_CHOICES.map((l) => ({ value: l.code, label: l.name }))]}
      />
      {AUTO_SETTINGS.map(({ key, label, hint }) => (
        <Switch
          key={key}
          label={label}
          hint={hint}
          checked={me.prefs[key] !== false}
          onChange={(on) => void update({ token, prefsPatch: { [key]: on } })}
        />
      ))}
    </Group>
  );
}

function TasteSection() {
  return (
    <Group>
      <SimklConnection />
      <Ratings />
    </Group>
  );
}

function HomeSection() {
  const { token, me } = useAuthed();
  const update = useUpdateProfile();
  return (
    <>
      <Group flat>
        <Switch
          label="Play trailers on Home"
          hint="Trailers play muted."
          checked={me.prefs.trailers !== false}
          onChange={(trailers) => void update({ token, prefsPatch: { trailers } })}
        />
      </Group>
      <h2 className="mt-10 mb-3 text-subhead font-semibold">Rows</h2>
      <Group>
        <HomeRows />
      </Group>
    </>
  );
}

function DisplaySection() {
  const { token, me } = useAuthed();
  const update = useUpdateProfile();
  const [bubbles, setBubbles] = useBubbleGlass();
  const fullscreen = useFullscreen();
  const showShortcuts = useMedia("(hover: hover) and (pointer: fine)");
  const openFullscreen = useOpenFullscreen();
  return (
    <Group flat>
      <InstallApp />
      <Switch
        label="Sounds"
        hint="Party alerts and Up next."
        checked={me.prefs.sounds}
        onChange={(sounds) => void update({ token, prefsPatch: { sounds } })}
      />
      {/* Kept on this device, not the profile: it's about the screen and the machine. */}
      <Switch
        label="Bubble glass"
        badge="Beta"
        hint="Translucent controls on this device."
        checked={bubbles}
        onChange={setBubbles}
      />
      {canFullscreen() && (
        <Switch
          label="Full screen"
          hint={showShortcuts ? "Press F to toggle or Esc to exit." : undefined}
          checked={fullscreen}
          onChange={() => toggleFullscreen()}
        />
      )}
      {openFullscreen && (
        <Switch
          label="Open in full screen"
          checked={openFullscreen[0]}
          onChange={openFullscreen[1]}
        />
      )}
    </Group>
  );
}

function PrivacySection() {
  const { token, me } = useAuthed();
  const update = useUpdateProfile();
  const others = (useQuery(api.profiles.list, { token }) ?? []).filter((p) => !p.temporary && p._id !== me._id);
  const friend = others.length === 1 ? others[0].name : "Others";
  return (
    <Group flat>
      <Switch
        label="Private mode"
        hint={`${friend} won’t see what you watch. Party invites still go through.`}
        checked={!!me.prefs.private}
        onChange={(on) => void update({ token, prefsPatch: { private: on } })}
      />
      {!me.sharedViewer && !me.temporary && <PublicPage />}
    </Group>
  );
}

function PinSection() {
  return (
    <Group>
      <PinForm />
    </Group>
  );
}

type SectionDef = { id: string; title: string; lede?: string; icon: React.ReactNode; body: React.ReactNode; value?: string };

/** The sections, in the order the list shows them. The app's own appears only in Krida's apps. */
function useSections(): SectionDef[][] {
  const { me } = useAuthed();
  const app = useAppUpdate();
  const downloading = useDownloadCount();
  const appSection: SectionDef[] = app
    ? [
        {
          id: "app",
          title: app.name,
          icon: app.name === "Krida for Android" ? <DeviceMobileIcon /> : <DesktopIcon />,
          body: <AppSettings />,
          value: app.status.state === "ready" ? "Update ready" : app.version,
        },
      ]
    : [];
  return [
    [
      { id: "profile", title: "Profile", icon: <UserIcon />, body: <ProfileSection /> },
      { id: "playback", title: "Playback", icon: <FilmStripIcon />, body: <PlaybackSection /> },
      {
        id: "downloads",
        title: "Downloads",
        icon: <DownloadSimpleIcon />,
        body: <Downloads />,
        value: downloading ? `${downloading} downloading` : undefined,
      },
      { id: "taste", title: "Your taste", icon: <HeartIcon />, body: <TasteSection /> },
      { id: "home", title: "Home", icon: <HouseIcon />, body: <HomeSection /> },
    ],
    [
      { id: "display", title: "Display and sound", icon: <MonitorIcon />, body: <DisplaySection /> },
      ...appSection,
      {
        id: "privacy",
        title: "Privacy",
        icon: <EyeSlashIcon />,
        body: <PrivacySection />,
        value: me.prefs.private ? "On" : "Off",
      },
      { id: "account", title: "Account", icon: <LockIcon />, body: <AccountSection /> },
      {
        id: "pin",
        title: "PIN",
        lede: "Choose how your profile opens on devices signed in to your account.",
        icon: <NumpadIcon />,
        body: <PinSection />,
        value: me.hasPin ? "On" : "Off",
      },
    ],
  ];
}

const DESKTOP = "(min-width: 48rem)";

/**
 * Settings as a list of sections, like a phone's Settings app. A computer keeps the list at the left and shows one
 * section beside it; a phone shows the list, and a section on its own page with a way back to it.
 */
export function SettingsPage() {
  // Bubble glass bounces buttons, too much for a row this wide, so its rows give gently.
  const row = "press-soft";
  const { me } = useAuthed();
  const { signOut } = useSession();
  const { section } = useParams();
  const wide = useMedia(DESKTOP);
  const groups = useSections().map(group => group.filter(s => {
    if (s.id === "account") return !me.managed && !me.sharedViewer && !me.temporary;
    if (s.id === "pin") return !me.sharedViewer && !me.temporary;
    return true;
  }));
  const all = groups.flat();
  // Simkl sends people back to #connections, from before Settings had sections.
  if (!section && location.hash === "#connections") return <Navigate to="/settings/taste" replace />;
  const open = all.find((s) => s.id === section) ?? (wide && !section ? all[0] : undefined);
  if (section && !open) return <Navigate to="/settings" replace />;

  const who = (
    <div className="flex items-center gap-3">
      <Avatar name={me.name} hue={me.hue} size={wide ? 40 : 52} />
      <div className="min-w-0">
        <p className={cx("truncate font-semibold", wide ? "text-subhead" : "font-display text-display")}>{me.name}</p>
        <p className="text-body text-fg-faint">Settings</p>
      </div>
    </div>
  );

  if (!wide && !open)
    return (
      <main className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 pt-20 pb-32">
        <h1 className="sr-only">Settings</h1>
        {who}
        <Link to="/remote" className={cx(row, "flex min-h-14 items-center gap-4 rounded-sheet bg-surface px-5 text-subhead")}>
          <TelevisionSimpleIcon size={20} /><span className="flex-1 font-medium">TV remote</span><CaretRightIcon />
        </Link>
        {groups.map((g, i) => (
          <nav key={i} aria-label={i === 0 ? "Your settings" : "This device and account"} className="flex flex-col divide-y divide-line rounded-sheet bg-surface shadow-raised">
            {g.map((s) => (
              <Link key={s.id} to={`/settings/${s.id}`} className={cx(row, "flex min-h-14 items-center gap-4 px-5 text-subhead")}>
                <span className="text-[20px] text-fg-muted">{s.icon}</span>
                <span className="flex-1 font-medium">{s.title}</span>
                {s.value && <span className="text-body text-fg-faint">{s.value}</span>}
                <CaretRightIcon aria-hidden className="text-fg-faint" />
              </Link>
            ))}
          </nav>
        ))}
        <button onClick={() => void signOut()} className={cx(row, "flex min-h-14 items-center gap-4 rounded-sheet bg-surface px-5 text-subhead font-medium text-danger shadow-raised")}>
          <SignOutIcon className="text-[20px]" />
          Sign out
        </button>
      </main>
    );

  const body = open && (
    <section aria-labelledby="settings-title" className="min-w-0">
      {!wide && (
        <Link to="/settings" className="-ml-2 mb-4 inline-flex h-11 items-center gap-1 rounded-full pr-3 pl-2 text-body font-medium text-fg-muted hover:text-fg">
          <CaretLeftIcon />
          Settings
        </Link>
      )}
      <h1 id="settings-title" className="font-display text-display font-semibold">
        {open.title}
      </h1>
      {open.lede && <p className="mt-1 text-body text-fg-muted">{open.lede}</p>}
      <div className="mt-5">{open.body}</div>
    </section>
  );

  if (!wide) return <main className="mx-auto w-full max-w-xl px-4 pt-18 pb-32">{body}</main>;

  return (
    <main className="mx-auto grid w-full max-w-5xl grid-cols-[15rem_minmax(0,1fr)] gap-14 px-8 pt-24 pb-32">
      <nav aria-label="Settings" className="sticky top-24 flex flex-col gap-1 self-start">
        <div className="px-3 pb-5">{who}</div>
        <Link to="/remote" className="flex h-11 items-center gap-3 rounded-control px-3 text-body font-medium text-fg-muted hover:bg-white/5 hover:text-fg">
          <TelevisionSimpleIcon size={18} />TV remote
        </Link>
        {groups.map((g, i) => (
          <div key={i} className={cx("flex flex-col gap-1", i > 0 && "mt-3 border-t border-line pt-3")}>
            {g.map((s) => (
              <Link
                key={s.id}
                to={`/settings/${s.id}`}
                replace
                aria-current={s === open ? "page" : undefined}
                className={cx(
                  "flex h-10 items-center gap-3 rounded-[12px] px-3 text-body font-medium",
                  s === open ? "fill-raised bg-white/8 text-fg" : "fill-hover text-fg-muted hover:bg-white/5 hover:text-fg",
                )}
              >
                <span className="text-[18px]">{s.icon}</span>
                <span className="min-w-0 flex-1 truncate">{s.title}</span>
              </Link>
            ))}
          </div>
        ))}
        <div className="mt-3 border-t border-line pt-3" />
        <button
          onClick={() => void signOut()}
          className="flex h-10 items-center gap-3 rounded-[12px] px-3 text-body font-medium text-danger hover:bg-danger/10"
        >
          <SignOutIcon className="text-[18px]" />
          Sign out
        </button>
      </nav>
      {body}
    </main>
  );
}
