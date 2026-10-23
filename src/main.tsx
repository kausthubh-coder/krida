import { lazy, StrictMode, Suspense, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Outlet, Route, Routes, useLocation } from "react-router";
import { ConvexProvider, ConvexReactClient, useConvex, useMutation } from "convex/react";
import { api } from "../convex/_generated/api";
import { MotionConfig } from "motion/react";
import { Toaster } from "sonner";
import "./styles.css";
import { SessionProvider, useSession } from "./data/session";
import { MineProvider } from "./data/mine";
import { SyncProvider } from "./data/sync";
import { useRecsRefresh } from "./features/home";
import { ConvexQueryCacheProvider } from "convex-helpers/react/cache/provider";
import { useScrollMemory } from "./app/scroll";
import { setSoundsEnabled, unlockAudioOnFirstGesture } from "./ui/sound";
import { startRefraction } from "./ui/refraction";
import { applySurfaces } from "./ui/surfaces";
import { startKeyboardRepair } from "./ui/keyboard";
import { startInstallPrompt } from "./ui/install";
import { startAndroid } from "./platform/android";
import { useNewBuildNotice, useOfflineNotice, useOnline } from "./ui/appStatus";
import { ProfileGate, Settings, ConnectSimkl } from "./features/settings";
import { JoinTemporary, InviteListener, PartyUIProvider, PartyProvider, PartyDock } from "./features/party";
import { Search, SearchDraftProvider, useSearchShortcut } from "./features/search";
import { Title } from "./features/title";
import { NotFound } from "./app/NotFound";
import { BottomEdge, BottomNav, EdgeBack, NavDock, TopNav } from "./app/nav";
import { useFullscreenShortcut } from "./ui/fullscreen";
import { SHORT, useMedia } from "./ui/media";
import { Spinner } from "./ui/ui";
import { reloadOntoNewBuild } from "./ui/lazyPage";
import { CONVEX_URL } from "./data/backend";
import { warmPlace } from "./data/prefetch";
import { keptPlace } from "./app/places";
import { Pages } from "./app/Pages";

// The player (and hls.js) loads only when someone starts watching.
const Watch = lazy(() => import("./features/player").then((m) => ({ default: m.Watch }), reloadOntoNewBuild));

const convex = new ConvexReactClient(CONVEX_URL);
unlockAudioOnFirstGesture();
applySurfaces();
startRefraction();
startKeyboardRepair();
startInstallPrompt();
startAndroid();
// Installable, and opening at once like an app (public/sw.js). Not in dev, where Vite's files change under one name.
if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => {});

function Gate() {
  const { token, me, setToken } = useSession();
  const online = useOnline();
  useOfflineNotice();
  useNewBuildNotice(useLocation().pathname.startsWith("/watch/"));
  // Opening on Home or the Library, its first queries go out with the session check rather than after it.
  const convex = useConvex();
  useEffect(() => {
    const opened = keptPlace(location.pathname);
    if (token && opened) warmPlace(convex, token, opened);
  }, [convex, token]);
  // A token the server no longer knows (signed out elsewhere, password changed) goes back to the gate.
  useEffect(() => {
    if (token && me === null) setToken(null);
  }, [token, me, setToken]);
  useEffect(() => {
    setSoundsEnabled(me?.prefs.sounds ?? true);
  }, [me?.prefs.sounds]);
  // Opening Krida, or coming back to it, catches up with Simkl. The server decides whether it's due
  // (at most every ten minutes); this only avoids asking more than once a minute.
  const touchSimkl = useMutation(api.simkl.touch);
  const signedIn = !!me;
  useEffect(() => {
    if (!token || !signedIn) return;
    let last = 0;
    const touch = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 60_000) return;
      last = Date.now();
      void touchSimkl({ token }).catch(() => {});
    };
    touch();
    document.addEventListener("visibilitychange", touch);
    window.addEventListener("focus", touch);
    return () => {
      document.removeEventListener("visibilitychange", touch);
      window.removeEventListener("focus", touch);
    };
  }, [token, signedIn, touchSimkl]);

  if (!token) return <ProfileGate />;
  if (me === undefined)
    return (
      <div className="grid min-h-dvh place-items-center">
        {/* Opened from the home screen with no connection: say so, rather than wait without end. */}
        {online ? (
          <Spinner className="text-fg-faint" />
        ) : (
          <p className="max-w-[30ch] px-4 text-center text-body text-fg-muted">You’re offline. Krida opens once you’re back online.</p>
        )}
      </div>
    );
  if (me === null) return <ProfileGate />;
  return (
    <PartyProvider>
      <PartyUIProvider>
        <InviteListener />
        <SyncProvider key={token}>
          <MineProvider>
            <RecsRefresh />
            <Outlet />
          </MineProvider>
        </SyncProvider>
      </PartyUIProvider>
    </PartyProvider>
  );
}

/** Keeps this profile's picks up to date while it's signed in. */
function RecsRefresh() {
  useRecsRefresh();
  return null;
}

function Shell() {
  useScrollMemory();
  useSearchShortcut();
  useFullscreenShortcut();
  // Only the nav this screen shows is mounted: a hidden one would still measure and re-render on every page.
  const wide = useMedia("(min-width: 768px)");
  const short = useMedia(SHORT);
  return (
    <SearchDraftProvider>
      <TopNav />
      <EdgeBack />
      {/* The docked Party panel sets --dock-width, so the page makes room beside it. The bottom keeps
          clear of the floating dock (the tab bar on phones); a sideways phone's rail is at the left instead. The top
          starts below the status bar; artwork at the top of a page pulls back up under it (-mt-(--inset-top)). */}
      <div className="pt-(--inset-top) pr-(--dock-width) pb-[calc(76px+var(--dock-bottom))] pl-(--rail-pad,0px) md:pb-24 short:pb-8">
        <Pages />
      </div>
      <PartyDock />
      <BottomEdge />
      {wide && !short ? <NavDock /> : <BottomNav rail={short} />}
    </SearchDraftProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConvexProvider client={convex}>
      {/* Pages keep their queries for a few minutes after you leave them, so going back is instant. */}
      <ConvexQueryCacheProvider expiration={3 * 60_000}>
        <SessionProvider>
          <MotionConfig reducedMotion="user">
            <BrowserRouter>
              <Routes>
                <Route path="/join" element={<JoinTemporary />} />
                <Route element={<Gate />}>
                  <Route
                    path="/watch/:roomId"
                    element={
                      <Suspense fallback={<div className="h-dvh bg-black" />}>
                        <Watch />
                      </Suspense>
                    }
                  />
                  <Route element={<Shell />}>
                    {/* Home and Library are drawn by Pages, which keeps them; these only claim their paths. */}
                    <Route index element={null} />
                    <Route path="search" element={<Search />} />
                    <Route path="title/:type/:id" element={<Title />} />
                    <Route path="library" element={null} />
                    <Route path="settings" element={<Settings />} />
                    <Route path="connect/simkl" element={<ConnectSimkl />} />
                    <Route path="*" element={<NotFound />} />
                  </Route>
                </Route>
              </Routes>
            </BrowserRouter>
            <Toaster
              theme="dark"
              position="bottom-right"
              offset={{ bottom: "var(--toast-bottom, 96px)", right: "calc(24px + var(--dock-width, 0px))" }}
              mobileOffset={{ bottom: "calc(76px + var(--dock-bottom))" }}
              toastOptions={{
                className: "glass-thick! text-fg! border-0! rounded-[20px]! font-sans!",
              }}
            />
          </MotionConfig>
        </SessionProvider>
      </ConvexQueryCacheProvider>
    </ConvexProvider>
  </StrictMode>,
);
