import { useEffect, useState } from "react";
import { useAuthActions } from "@convex-dev/auth/react";
import { useMutation, useQuery } from "convex/react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Archive,
  Bell,
  Compass,
  Headphones,
  KeyRound,
  Link2,
  LogOut,
  Moon,
  Palette,
  RotateCcw,
  Settings as SettingsIcon,
  Sparkles,
  Zap,
} from "lucide-react";
import { api } from "../../../convex/_generated/api";
import { useAppStore } from "@/store";
import { useIsMobile } from "@/hooks/useIsMobile";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { IosSheet } from "@/components/mobile/IosSheet";
import { IosBackButton } from "@/components/mobile/IosNavBar";
import { IosInsetGroup, IosInsetRow } from "@/components/mobile/IosInsetGroup";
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

const MOBILE_TAB_TITLES: Record<TabId, string> = {
  appearance: "Appearance",
  colors: "Highlight Colors",
  shortcuts: "Keyboard Shortcuts",
  notifications: "Notifications",
  voice: "Voice & Audio",
  ai: "AI & MCP",
  account: "Account",
};

export function SettingsDialog() {
  const location = useLocation();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { signOut } = useAuthActions();
  const user = useQuery(api.users.currentUser);
  const usage = useQuery(api.billing.getUsage);
  const archiveCount = useQuery(api.archive.count)?.total ?? 0;

  const settingsModalOpen = useAppStore((s) => s.settingsModalOpen);
  const activeTab = useAppStore((s) => s.settingsTab);
  const settingsDirectMobileTab = useAppStore((s) => s.settingsDirectMobileTab);
  const openSettings = useAppStore((s) => s.openSettings);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const setSettingsTab = useAppStore((s) => s.setSettingsTab);
  const setConnectExtensionModalOpen = useAppStore(
    (s) => s.setConnectExtensionModalOpen,
  );
  const setFeatureAtlasOpen = useAppStore((s) => s.setFeatureAtlasOpen);
  const setOnboardingOpen = useAppStore((s) => s.setOnboardingOpen);
  const setPricingModalOpen = useAppStore((s) => s.setPricingModalOpen);
  const [mobileSubpage, setMobileSubpage] = useState<TabId | null>(null);

  useEffect(() => {
    if (!settingsModalOpen) {
      setMobileSubpage(null);
    } else if (settingsDirectMobileTab) {
      setMobileSubpage(settingsDirectMobileTab);
    }
  }, [settingsModalOpen, settingsDirectMobileTab]);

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

  if (isMobile) {
    const initials = user?.name
      ? user.name
          .split(" ")
          .map((n: string) => n[0])
          .join("")
          .toUpperCase()
          .slice(0, 2)
      : "M";

    const usedUnits = usage ? (usage.units ?? usage.count) : 0;

    return (
      <IosSheet
        open={settingsModalOpen}
        onOpenChange={handleOpenChange}
        title={mobileSubpage ? MOBILE_TAB_TITLES[mobileSubpage] : "Settings"}
        height="full"
        testId="settings-dialog"
        leftAction={
          mobileSubpage ? (
            <IosBackButton
              label="Settings"
              onClick={() => setMobileSubpage(null)}
            />
          ) : undefined
        }
      >
        {mobileSubpage ? (
          <div className="animate-ios-push px-4 pb-10 pt-4">
            <div className="rounded-[16px] border border-rule/60 bg-[var(--ios-grouped-card)] p-4">
              {mobileSubpage === "colors" && (
                <ColorsTab colors={colors} updateColors={updateColors} />
              )}
              {mobileSubpage === "appearance" && (
                <AppearanceTab
                  theme={theme}
                  setTheme={setTheme}
                  typography={typography}
                  setTypography={setTypography}
                />
              )}
              {mobileSubpage === "shortcuts" && <ShortcutsTab />}
              {mobileSubpage === "notifications" && <NotificationsTab />}
              {mobileSubpage === "voice" && <VoiceTab />}
              {mobileSubpage === "ai" && <AITab />}
              {mobileSubpage === "account" && (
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
        ) : (
          <div className="space-y-6 px-4 pb-10 pt-4">
            {/* Apple ID–style Account Summary Card */}
            <IosInsetGroup>
              <button
                type="button"
                onClick={() => {
                  setSettingsTab("account");
                  setMobileSubpage("account");
                }}
                className="ios-chrome flex w-full items-center gap-3.5 px-4 py-3.5 text-left active:bg-paper-2"
              >
                <Avatar className="h-14 w-14 shrink-0 ring-1 ring-rule">
                  <AvatarImage src={user?.image ?? ""} />
                  <AvatarFallback className="bg-[oklch(68%_0.09_40)] text-[18px] font-semibold text-paper">
                    {initials}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-display text-[19px] font-semibold text-ink">
                    {user?.name ?? "Marginalia Account"}
                  </div>
                  <div className="truncate text-[13px] text-ink-4">
                    {user?.email ?? ""}
                  </div>
                  {usage && (
                    <div className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-paper-2 px-2 py-0.5 font-mono text-[10.5px] text-ink-3">
                      {usage.plan === "premium"
                        ? "Premium Plan"
                        : `Free · ${usedUnits} / ${usage.limit} units`}
                    </div>
                  )}
                </div>
              </button>
              {usage && usage.plan !== "premium" && (
                <>
                  <div className="ml-4 h-[0.5px] bg-[var(--ios-hairline)]" />
                  <IosInsetRow
                    icon={<Zap size={16} />}
                    iconBg="bg-accent-tint text-accent-2"
                    label="Upgrade to Premium"
                    chevron
                    showDivider={false}
                    onClick={() => {
                      handleOpenChange(false);
                      setPricingModalOpen(true);
                    }}
                  />
                </>
              )}
            </IosInsetGroup>

            <IosInsetGroup title="Preferences">
              <IosInsetRow
                icon={<Moon size={16} />}
                iconBg="bg-hl-violet text-hl-violet-ink"
                label="Appearance"
                value={
                  theme === "system"
                    ? "Auto"
                    : theme === "dark"
                      ? "Dark"
                      : "Light"
                }
                chevron
                onClick={() => {
                  setSettingsTab("appearance");
                  setMobileSubpage("appearance");
                }}
              />
              <IosInsetRow
                icon={<Palette size={16} />}
                iconBg="bg-hl-amber text-hl-amber-ink"
                label="Highlight Colors"
                chevron
                onClick={() => {
                  setSettingsTab("colors");
                  setMobileSubpage("colors");
                }}
              />
              <IosInsetRow
                icon={<Headphones size={16} />}
                iconBg="bg-hl-sky text-hl-sky-ink"
                label="Voice & Audio"
                chevron
                onClick={() => {
                  setSettingsTab("voice");
                  setMobileSubpage("voice");
                }}
              />
              <IosInsetRow
                icon={<Bell size={16} />}
                iconBg="bg-hl-rose text-hl-rose-ink"
                label="Notifications"
                chevron
                showDivider={false}
                onClick={() => {
                  setSettingsTab("notifications");
                  setMobileSubpage("notifications");
                }}
              />
            </IosInsetGroup>

            <IosInsetGroup title="Intelligence & Storage">
              <IosInsetRow
                icon={<Sparkles size={16} />}
                iconBg="bg-accent-tint text-accent-2"
                label="AI & MCP"
                chevron
                onClick={() => {
                  setSettingsTab("ai");
                  setMobileSubpage("ai");
                }}
              />
              <IosInsetRow
                icon={<Archive size={16} />}
                iconBg="bg-paper-2 text-ink-3"
                label="Recently Deleted"
                value={archiveCount || undefined}
                chevron
                showDivider={false}
                onClick={() => {
                  handleOpenChange(false);
                  navigate("/archive");
                }}
              />
            </IosInsetGroup>

            <IosInsetGroup title="Discover & Connect">
              <IosInsetRow
                icon={<Compass size={16} />}
                iconBg="bg-hl-sage text-hl-sage-ink"
                label="Explore Features"
                chevron
                onClick={() => {
                  handleOpenChange(false);
                  setFeatureAtlasOpen(true);
                }}
              />
              <IosInsetRow
                icon={<RotateCcw size={16} />}
                iconBg="bg-paper-2 text-ink-3"
                label="Replay Onboarding"
                chevron
                onClick={() => {
                  handleOpenChange(false);
                  setOnboardingOpen(true);
                }}
              />
              <IosInsetRow
                icon={<Link2 size={16} />}
                iconBg="bg-paper-2 text-ink-3"
                label="Connect Browser Extension"
                chevron
                showDivider={false}
                onClick={() => {
                  handleOpenChange(false);
                  setConnectExtensionModalOpen(true);
                }}
              />
            </IosInsetGroup>

            <IosInsetGroup>
              <IosInsetRow
                icon={<LogOut size={16} />}
                iconBg="bg-red-500/12 text-red-600 dark:text-red-400"
                label="Sign Out"
                destructive
                showDivider={false}
                onClick={() => void signOut()}
              />
            </IosInsetGroup>
          </div>
        )}
      </IosSheet>
    );
  }

  return (
    <Dialog open={settingsModalOpen} onOpenChange={handleOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        data-testid="settings-dialog"
        onOpenAutoFocus={(e) => e.preventDefault()}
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
