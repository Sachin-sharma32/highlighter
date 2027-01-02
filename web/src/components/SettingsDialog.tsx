import { useEffect, useState } from "react";
import { useAuthActions } from "@convex-dev/auth/react";
import { useMutation, useQuery } from "convex/react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Bell,
  Headphones,
  KeyRound,
  Moon,
  Palette,
  Settings as SettingsIcon,
  Sparkles,
} from "lucide-react";
import { api } from "../../../convex/_generated/api";
import { useAppStore } from "@/store";
import {
  APPEARANCE_CHANGE_EVENT,
  applyAppearanceSettings,
  readStoredAppearance,
  safeWriteAppearance,
  type AppTheme,
  type TypographyChoice,
} from "@/lib/appearance";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { NavButton } from "@/routes/Settings/components/NavButton";
import { AppearanceTab } from "@/routes/Settings/tabs/AppearanceTab";
import { ColorsTab } from "@/routes/Settings/tabs/ColorsTab";
import { ShortcutsTab } from "@/routes/Settings/tabs/ShortcutsTab";
import { NotificationsTab } from "@/routes/Settings/tabs/NotificationsTab";
import { VoiceTab } from "@/routes/Settings/tabs/VoiceTab";
import { AITab } from "@/routes/Settings/tabs/AITab";
import { AccountTab } from "@/routes/Settings/tabs/AccountTab";
import {
  DEFAULT_COLORS,
  readStoredJson,
  type ColorSetting,
  type TabId,
} from "@/routes/Settings/lib";

const VALID_TABS: readonly TabId[] = [
  "appearance",
  "colors",
  "shortcuts",
  "notifications",
  "voice",
  "ai",
  "account",
];

export function SettingsDialog() {
  const location = useLocation();
  const navigate = useNavigate();
  const { signOut } = useAuthActions();
  const user = useQuery(api.users.currentUser);

  const settingsModalOpen = useAppStore((s) => s.settingsModalOpen);
  const activeTab = useAppStore((s) => s.settingsTab);
  const openSettings = useAppStore((s) => s.openSettings);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const setSettingsTab = useAppStore((s) => s.setSettingsTab);
  const setConnectExtensionModalOpen = useAppStore(
    (s) => s.setConnectExtensionModalOpen,
  );

  // Support direct links to /settings or /settings/:tab by opening the modal
  // over the dashboard on that exact tab.
  useEffect(() => {
    const match = location.pathname.match(/^\/settings(?:\/([^/]+))?$/);
    if (!match) return;
    const rawTab = match[1] as TabId | undefined;
    const nextTab: TabId =
      rawTab && VALID_TABS.includes(rawTab) ? rawTab : "colors";
    openSettings(nextTab);
  }, [location.pathname, openSettings]);

  const [theme, setTheme] = useState<AppTheme>(
    () => readStoredAppearance().theme,
  );
  const [typography, setTypography] = useState<TypographyChoice>(
    () => readStoredAppearance().typography,
  );

  const fetchedColors = useQuery(api.settings.getColors);
  const saveColorsToConvex = useMutation(api.settings.saveColors);
  const [localColors, setLocalColors] = useState<ColorSetting[] | null>(null);

  const baseColors = fetchedColors
    ? (fetchedColors as ColorSetting[])
    : DEFAULT_COLORS;
  const colors = localColors ?? baseColors;

  useEffect(() => {
    if (
      fetchedColors === null &&
      !localStorage.getItem("marginalia.migratedColors")
    ) {
      const local = readStoredJson(
        "marginalia.highlightColors",
        DEFAULT_COLORS,
      );
      setLocalColors(local);
      void saveColorsToConvex({ colors: local });
      localStorage.setItem("marginalia.migratedColors", "true");
    }
  }, [fetchedColors, saveColorsToConvex]);

  useEffect(() => {
    safeWriteAppearance(theme, typography);
    applyAppearanceSettings(theme, typography);
  }, [theme, typography]);

  // Keep Settings state in sync if theme is changed externally (e.g. via ⌘K).
  useEffect(() => {
    function onAppearanceChange() {
      const stored = readStoredAppearance();
      setTheme((prev) => (prev === stored.theme ? prev : stored.theme));
      setTypography((prev) =>
        prev === stored.typography ? prev : stored.typography,
      );
    }
    window.addEventListener(APPEARANCE_CHANGE_EVENT, onAppearanceChange);
    return () =>
      window.removeEventListener(APPEARANCE_CHANGE_EVENT, onAppearanceChange);
  }, []);

  function updateColors(next: ColorSetting[]) {
    setLocalColors(next);
    void saveColorsToConvex({ colors: next });
  }

  function handleOpenChange(open: boolean) {
    if (open) {
      openSettings();
      return;
    }
    closeSettings();
    if (/^\/settings(?:\/|$)/.test(location.pathname)) {
      navigate("/notes", { replace: true });
    }
  }

  return (
    <Dialog open={settingsModalOpen} onOpenChange={handleOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        data-testid="settings-dialog"
        className="flex h-[min(86vh,700px)] w-[calc(100vw-24px)] flex-col gap-0 overflow-hidden rounded-2xl border-rule-2 bg-paper p-0 font-ui shadow-paper-3 sm:max-w-[920px] md:flex-row"
      >
        <DialogTitle className="sr-only">Settings</DialogTitle>

        {/* Left sidebar rail */}
        <aside className="shrink-0 border-b border-rule bg-paper-2 px-3 py-3 md:w-[214px] md:border-b-0 md:border-r md:px-3 md:py-5">
          <div className="mb-2.5 px-2 font-mono text-[10px] font-medium uppercase tracking-[0.18em] text-ink-4 md:mb-3.5">
            Settings
          </div>
          <nav className="flex gap-1 overflow-x-auto pb-0.5 md:flex-col md:overflow-visible md:pb-0">
            <NavButton
              active={activeTab === "appearance"}
              icon={<Moon size={13} />}
              label="Appearance"
              onClick={() => setSettingsTab("appearance")}
            />
            <NavButton
              active={activeTab === "colors"}
              icon={<Palette size={13} />}
              label="Highlight colors"
              onClick={() => setSettingsTab("colors")}
            />
            <NavButton
              active={activeTab === "shortcuts"}
              icon={<KeyRound size={13} />}
              label="Shortcuts"
              onClick={() => setSettingsTab("shortcuts")}
            />
            <NavButton
              active={activeTab === "notifications"}
              icon={<Bell size={13} />}
              label="Notifications"
              onClick={() => setSettingsTab("notifications")}
            />
            <NavButton
              active={activeTab === "voice"}
              icon={<Headphones size={13} />}
              label="Voice & Audio"
              onClick={() => setSettingsTab("voice")}
            />
            <NavButton
              active={activeTab === "ai"}
              icon={<Sparkles size={13} />}
              label="AI & MCP"
              onClick={() => setSettingsTab("ai")}
            />
            <NavButton
              active={activeTab === "account"}
              icon={<SettingsIcon size={13} />}
              label="Account"
              onClick={() => setSettingsTab("account")}
            />
          </nav>
        </aside>

        {/* Right scrollable settings pane */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-8 pt-6 md:px-8 md:pb-10 md:pt-8">
          <div className="mx-auto w-full max-w-[660px]">
            {activeTab === "colors" && (
              <ColorsTab colors={colors} updateColors={updateColors} />
            )}
            {activeTab === "appearance" && (
              <AppearanceTab
                theme={theme}
                setTheme={setTheme}
                typography={typography}
                setTypography={setTypography}
              />
            )}
            {activeTab === "shortcuts" && <ShortcutsTab />}
            {activeTab === "notifications" && <NotificationsTab />}
            {activeTab === "voice" && <VoiceTab />}
            {activeTab === "ai" && <AITab />}
            {activeTab === "account" && (
              <AccountTab
                user={user}
                onConnect={() => {
                  handleOpenChange(false);
                  setConnectExtensionModalOpen(true);
                }}
                onSignOut={() => void signOut()}
              />
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
