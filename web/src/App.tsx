import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { useConvexAuth } from "convex/react";
import { TtsAudioProvider } from "@/contexts/TtsAudioContext";
import { GlobalTtsDock } from "@/components/GlobalTtsDock";
import Dashboard from "./routes/Dashboard";
import OAuthAuthorize from "./routes/OAuthAuthorize";
import Reader from "./routes/Reader";
import SignIn from "./routes/SignIn";
import TestSignIn from "./routes/TestSignIn";

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const location = useLocation();
  if (isLoading)
    return (
      <div className="flex h-screen items-center justify-center bg-paper text-sm text-ink-3">
        Loading…
      </div>
    );
  if (!isAuthenticated) {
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
  <RequireAuth>
    <Dashboard />
  </RequireAuth>
);

export default function App() {
  return (
    <TtsAudioProvider>
      <Routes>
        <Route path="/signin" element={<SignIn />} />
        {import.meta.env.DEV && (
          <Route path="/test-signin" element={<TestSignIn />} />
        )}
        <Route path="/" element={protectedDashboard} />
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
    </TtsAudioProvider>
  );
}
