import { useEffect, useState } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { useConvexAuth } from "convex/react";
import { TtsAudioProvider } from "@/contexts/TtsAudioContext";
import { GlobalTtsDock } from "@/components/GlobalTtsDock";
import { DesktopTitlebarOverlay } from "@/components/DesktopWindowControls";
import { OfflineWorkspace } from "@/components/OfflineWorkspace";
import { MobilePortraitLock } from "@/components/mobile/MobilePortraitLock";
import { isDesktopApp } from "@/lib/desktop";
import Dashboard from "./routes/Dashboard";
import DesktopBunnyOverlay from "./routes/DesktopBunnyOverlay";
import DesktopFocusHud from "./routes/DesktopFocusHud";
import DesktopMicroReview from "./routes/DesktopMicroReview";
import DesktopQuickCapture from "./routes/DesktopQuickCapture";
import DesktopSnipOverlay from "./routes/DesktopSnipOverlay";
import DesktopSpotlight from "./routes/DesktopSpotlight";
import OAuthAuthorize from "./routes/OAuthAuthorize";
import Reader from "./routes/Reader";
import SignIn from "./routes/SignIn";
import TestSignIn from "./routes/TestSignIn";

const DESKTOP_AUTH_OFFLINE_TIMEOUT_MS = 2500;

function RequireAuth({
  children,
  fallback,
  offlineFallback,
  allowOfflinePassthrough = false,
}: {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  offlineFallback?: React.ReactNode;
  allowOfflinePassthrough?: boolean;
}) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const location = useLocation();
  const desktop = isDesktopApp();
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [authTimedOut, setAuthTimedOut] = useState(false);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      setAuthTimedOut(false);
    };
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // If the desktop app opens while network is unreachable (even when Windows
  // reports navigator.onLine === true behind a dead Wi-Fi/router), fall through
  // to the local SQLite Offline Workspace after 2.5s instead of hanging on "Loading…".
  useEffect(() => {
    if (!desktop || !isLoading) {
      setAuthTimedOut(false);
      return;
    }
    const id = window.setTimeout(
      () => setAuthTimedOut(true),
      DESKTOP_AUTH_OFFLINE_TIMEOUT_MS,
    );
    return () => window.clearTimeout(id);
  }, [desktop, isLoading]);

  const useDesktopOfflineMode =
    desktop && (!online || (isLoading && authTimedOut));

  if (isLoading) {
    if (useDesktopOfflineMode) {
      if (allowOfflinePassthrough) return <>{children}</>;
      if (offlineFallback !== undefined) return <>{offlineFallback}</>;
    }
    if (fallback !== undefined) return <>{fallback}</>;
    return (
      <div className="flex h-screen items-center justify-center bg-paper text-sm text-ink-3">
        Loading…
      </div>
    );
  }
  if (!isAuthenticated) {
    if (desktop && !online) {
      if (allowOfflinePassthrough) return <>{children}</>;
      if (offlineFallback !== undefined) return <>{offlineFallback}</>;
    }
    const returnTo = `${location.pathname}${location.search}`;
    const target =
      returnTo && returnTo !== "/" && returnTo.startsWith("/")
        ? `/signin?returnTo=${encodeURIComponent(returnTo)}`
        : "/signin";
    return <Navigate to={target} replace />;
  }
  return <>{children}</>;
}

const protectedDashboard = (
  <RequireAuth offlineFallback={<OfflineWorkspace />}>
    <Dashboard />
  </RequireAuth>
);

function NonDashboardDesktopChrome() {
  const { pathname } = useLocation();
  const isNonDashboardRoute =
    pathname === "/signin" ||
    pathname === "/test-signin" ||
    pathname === "/oauth/authorize" ||
    pathname === "/reader";
  if (!isNonDashboardRoute) return null;
  return <DesktopTitlebarOverlay />;
}

export default function App() {
  return (
    <TtsAudioProvider>
      <NonDashboardDesktopChrome />
      <Routes>
        <Route path="/signin" element={<SignIn />} />
        {import.meta.env.DEV && (
          <Route path="/test-signin" element={<TestSignIn />} />
        )}
        <Route
          path="/desktop/capture"
          element={
            <RequireAuth>
              <DesktopQuickCapture />
            </RequireAuth>
          }
        />
        <Route
          path="/desktop/spotlight"
          element={
            <RequireAuth allowOfflinePassthrough>
              <DesktopSpotlight />
            </RequireAuth>
          }
        />
        <Route path="/desktop/snip" element={<DesktopSnipOverlay />} />
        <Route
          path="/desktop/hud"
          element={
            <RequireAuth fallback={null}>
              <DesktopFocusHud />
            </RequireAuth>
          }
        />
        <Route
          path="/desktop/bunny"
          element={
            <RequireAuth fallback={null}>
              <DesktopBunnyOverlay />
            </RequireAuth>
          }
        />
        <Route
          path="/desktop/micro-review"
          element={
            <RequireAuth fallback={null}>
              <DesktopMicroReview />
            </RequireAuth>
          }
        />
        <Route path="/" element={protectedDashboard} />
        <Route path="/library" element={protectedDashboard} />
        <Route path="/inbox/*" element={protectedDashboard} />
        <Route path="/highlights/*" element={protectedDashboard} />
        <Route path="/with-notes/*" element={protectedDashboard} />
        <Route path="/notes/*" element={protectedDashboard} />
        <Route path="/books" element={protectedDashboard} />
        <Route path="/books/:bookId" element={protectedDashboard} />
        <Route path="/tasks" element={protectedDashboard} />
        <Route path="/review" element={protectedDashboard} />
        <Route path="/archive" element={protectedDashboard} />
        <Route path="/collections/*" element={protectedDashboard} />
        <Route path="/tags/*" element={protectedDashboard} />
        <Route path="/domains/*" element={protectedDashboard} />
        <Route path="/oauth/authorize" element={<OAuthAuthorize />} />
        <Route
          path="/reader"
          element={
            <RequireAuth>
              <Reader />
            </RequireAuth>
          }
        />
        <Route path="/settings" element={protectedDashboard} />
        <Route path="/settings/:tab" element={protectedDashboard} />
        <Route path="*" element={<Navigate to="/notes" replace />} />
      </Routes>
      <GlobalTtsDock />
      <MobilePortraitLock />
    </TtsAudioProvider>
  );
}
