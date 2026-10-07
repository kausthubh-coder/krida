import { lazy, StrictMode, Suspense, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Outlet, Route, Routes, useLocation } from "react-router";
import { ConvexProvider, ConvexReactClient, useMutation } from "convex/react";
import { api } from "../convex/_generated/api";
import { MotionConfig } from "motion/react";
import { Toaster } from "sonner";
import "./styles.css";
import { SessionProvider, useSession } from "./lib/session";
import { setSoundsEnabled, unlockAudioOnFirstGesture } from "./lib/sound";
import { ProfileGate } from "./routes/ProfileGate";
import { Home } from "./routes/Home";
import { Search } from "./routes/Search";
import { Title } from "./routes/Title";
import { Library } from "./routes/Library";
import { Settings } from "./routes/Settings";
import { ConnectSimkl } from "./routes/ConnectSimkl";
import { NotFound } from "./routes/NotFound";
import { BottomNav, TopNav } from "./components/nav";
import { InviteListener } from "./components/invites";
import { PartyUIProvider } from "./components/partyEntry";
import { PartyProvider } from "./lib/party";
import { Spinner } from "./components/ui";

// The player (and hls.js) loads only when someone starts watching.
const Watch = lazy(() => import("./routes/Watch").then((m) => ({ default: m.Watch })));

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL as string);
unlockAudioOnFirstGesture();

function Gate() {
  const { token, me, setToken } = useSession();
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
        <Spinner className="text-fg-faint" />
      </div>
    );
  if (me === null) return <ProfileGate />;
  return (
    <PartyProvider>
      <PartyUIProvider>
        <InviteListener />
        <Outlet />
      </PartyUIProvider>
    </PartyProvider>
  );
}

function Shell() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <>
      <TopNav />
      <div className="pb-[calc(56px+env(safe-area-inset-bottom))] md:pb-0">
        <Outlet />
      </div>
      <BottomNav />
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConvexProvider client={convex}>
      <SessionProvider>
        <MotionConfig reducedMotion="user">
          <BrowserRouter>
            <Routes>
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
                  <Route index element={<Home />} />
                  <Route path="search" element={<Search />} />
                  <Route path="title/:type/:id" element={<Title />} />
                  <Route path="library" element={<Library />} />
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
            offset={{ bottom: 24, right: 24 }}
            mobileOffset={{ bottom: 72 }}
            toastOptions={{
              className: "bg-overlay! text-fg! shadow-overlay! border-0! rounded-card! font-sans!",
            }}
          />
        </MotionConfig>
      </SessionProvider>
    </ConvexProvider>
  </StrictMode>,
);
