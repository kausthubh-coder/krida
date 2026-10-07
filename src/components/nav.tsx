import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import {
  ArrowLeftIcon,
  BooksIcon,
  PopcornIcon,
  GearSixIcon,
  HouseIcon,
  MagnifyingGlassIcon,
  SignOutIcon,
  UserSwitchIcon,
} from "@phosphor-icons/react";
import { useSession } from "../lib/session";
import { canGoBack } from "../party/shared";
import { PartyNavButton, usePartyEntry } from "./partyEntry";
import { Avatar, cx, IconButton } from "./ui";

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cx("font-display font-semibold tracking-[-0.02em] text-fg", className)}>
      krida<span className="text-accent">.</span>
    </span>
  );
}

const links = [
  { to: "/", label: "Home", icon: HouseIcon, end: true },
  { to: "/search", label: "Search", icon: MagnifyingGlassIcon, end: false },
  { to: "/library", label: "Library", icon: BooksIcon, end: false },
];

export function TopNav() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={cx(
        "fixed inset-x-0 top-0 z-40 transition-[background-color,backdrop-filter] duration-200",
        scrolled ? "bg-page/85 backdrop-blur-xl" : "bg-transparent",
      )}
    >
      {!scrolled && (
        <div aria-hidden className="pointer-events-none absolute inset-0 -bottom-8 bg-linear-to-b from-page/80 to-transparent" />
      )}
      <nav className="relative flex h-16 items-center gap-8 px-4 md:px-12">
        <div className="flex items-center gap-2">
          <BackButton />
          <Link to="/" className="rounded-control text-title" aria-label="Krida home">
            <Wordmark />
          </Link>
        </div>
        <ul className="hidden items-center gap-1 md:flex">
          {links.map((l) => (
            <li key={l.to}>
              <NavLink
                to={l.to}
                end={l.end}
                className={({ isActive }) =>
                  cx(
                    "relative flex h-9 items-center rounded-full px-3 text-body font-medium",
                    isActive ? "text-fg" : "text-fg-muted hover:text-fg",
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {l.label}
                    {isActive && <span className="absolute inset-x-3 -bottom-0.5 h-0.5 rounded-full bg-accent" />}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
        <div className="ml-auto flex min-w-0 items-center gap-3">
          <span className="hidden min-w-0 md:flex">
            <PartyNavButton />
          </span>
          <ProfileMenu />
        </div>
      </nav>
    </header>
  );
}

/** Detail pages get a way back to wherever you came from. */
function BackButton() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const topLevel = ["/", "/search", "/library", "/settings"].includes(pathname);
  if (topLevel) return null;
  return (
    <IconButton label="Back" className="-ml-2" onClick={() => (canGoBack() ? navigate(-1) : navigate("/"))}>
      <ArrowLeftIcon />
    </IconButton>
  );
}

function ProfileMenu() {
  const { me, signOut } = useSession();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!me) return null;
  const go = (to: string) => {
    setOpen(false);
    navigate(to);
  };

  return (
    <div ref={root} className="relative hidden md:block">
      <button
        ref={trigger}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="press flex items-center gap-2 rounded-full p-1 pr-3 hover:bg-white/8"
      >
        <Avatar name={me.name} hue={me.hue} size={32} />
        <span className="text-body font-medium text-fg-muted">{me.name}</span>
      </button>
      <div
        role="menu"
        data-open={open || undefined}
        className={cx(
          "absolute top-full right-0 mt-2 w-56 origin-top-right rounded-card bg-overlay p-1 shadow-overlay",
          "invisible scale-95 opacity-0 transition-[opacity,scale,visibility] duration-100 ease-in",
          "data-open:visible data-open:scale-100 data-open:opacity-100 data-open:duration-200 data-open:ease-snappy",
        )}
      >
        <MenuItem icon={<GearSixIcon />} onClick={() => go("/settings")}>
          Settings
        </MenuItem>
        <MenuItem
          icon={<UserSwitchIcon />}
          onClick={() => {
            setOpen(false);
            void signOut();
          }}
        >
          Switch profile
        </MenuItem>
        <div className="my-1 h-px bg-line" />
        <MenuItem
          icon={<SignOutIcon />}
          onClick={() => {
            setOpen(false);
            void signOut();
          }}
        >
          Sign out
        </MenuItem>
      </div>
    </div>
  );
}

function MenuItem({ icon, children, onClick }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      role="menuitem"
      onClick={onClick}
      className="flex h-10 w-full items-center gap-3 rounded-[8px] px-3 text-body text-fg-muted hover:bg-white/8 hover:text-fg"
    >
      <span className="text-[18px]">{icon}</span>
      {children}
    </button>
  );
}

export function BottomNav() {
  const { me } = useSession();
  const { entry, go } = usePartyEntry();
  const live = entry.kind !== "none";
  const tab = "flex h-14 flex-col items-center justify-center gap-1 text-caption font-medium";
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-page/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden">
      <ul className="grid grid-cols-5">
        {links.slice(0, 2).map((l) => (
          <li key={l.to}>
            <BottomLink to={l.to} end={l.end} label={l.label} icon={l.icon} />
          </li>
        ))}
        <li>
          <button onClick={go} className={cx(tab, "w-full", live ? "text-fg" : "text-fg-faint")}>
            <span className="relative">
              <PopcornIcon size={22} weight={live ? "fill" : "regular"} />
              {live && <span className="absolute -top-0.5 -right-1 size-2 rounded-full bg-success ring-2 ring-page" />}
            </span>
            {entry.kind === "theirs" ? "Join" : "Party"}
          </button>
        </li>
        <li>
          <BottomLink to="/library" end={false} label="Library" icon={BooksIcon} />
        </li>
        <li>
          <NavLink to="/settings" className={({ isActive }) => cx(tab, isActive ? "text-fg" : "text-fg-faint")}>
            {({ isActive }) => (
              <>
                {me && <Avatar name={me.name} hue={me.hue} size={22} className={isActive ? "ring-2 ring-accent" : ""} />}
                You
              </>
            )}
          </NavLink>
        </li>
      </ul>
    </nav>
  );
}

function BottomLink({
  to,
  end,
  label,
  icon: Icon,
}: {
  to: string;
  end: boolean;
  label: string;
  icon: typeof HouseIcon;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cx("flex h-14 flex-col items-center justify-center gap-1 text-caption font-medium", isActive ? "text-fg" : "text-fg-faint")
      }
    >
      {({ isActive }) => (
        <>
          <Icon size={22} weight={isActive ? "fill" : "regular"} />
          {label}
        </>
      )}
    </NavLink>
  );
}
