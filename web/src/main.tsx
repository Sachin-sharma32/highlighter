import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { ConvexReactClient } from "convex/react";
import { Toaster } from "@/components/ui/sonner";
import { useIsMobile } from "@/hooks/useIsMobile";
import {
  applyAppearanceSettings,
  readStoredAppearance,
  watchSystemTheme,
} from "@/lib/appearance";
import { isStandalonePwa } from "@/hooks/useIsMobile";
import { initDesktopRuntime } from "@/lib/desktop";
import App from "./App";
import "./index.css";

if (typeof document !== "undefined" && isStandalonePwa()) {
  document.documentElement.dataset.standalone = "true";
}

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL as string);
const appearance = readStoredAppearance();
applyAppearanceSettings(appearance.theme, appearance.typography);
watchSystemTheme();
initDesktopRuntime();

function ResponsiveToaster() {
  const isMobile = useIsMobile();
  return (
    <Toaster
      position={isMobile ? "top-center" : "bottom-right"}
      offset={isMobile ? "max(12px, env(safe-area-inset-top))" : undefined}
    />
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConvexAuthProvider client={convex}>
      <BrowserRouter>
        <App />
        <ResponsiveToaster />
      </BrowserRouter>
    </ConvexAuthProvider>
  </StrictMode>,
);
