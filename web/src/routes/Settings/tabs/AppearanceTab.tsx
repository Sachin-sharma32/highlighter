import { useEffect, useState } from "react";
import { Home, Monitor, Moon, Sun, Type } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  APPEARANCE_CHANGE_EVENT,
  TYPOGRAPHY_OPTIONS,
  getSystemTheme,
  type AppTheme,
  type ResolvedTheme,
  type TypographyChoice,
} from "@/lib/appearance";
import {
  readStartupTab,
  saveStartupTab,
  STARTUP_TAB_CHANGE_EVENT,
  STARTUP_TAB_OPTIONS,
  type StartupTabId,
} from "@/lib/startupTab";
import { SettingRow } from "../components/SettingRow";

const THEME_MODES: ReadonlyArray<{
  value: AppTheme;
  label: string;
  icon: typeof Sun;
}> = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

export function AppearanceTab({
  theme,
  setTheme,
  typography,
  setTypography,
}: {
  theme: AppTheme;
  setTheme: (theme: AppTheme) => void;
  typography: TypographyChoice;
  setTypography: (typography: TypographyChoice) => void;
}) {
  const [systemResolved, setSystemResolved] = useState<ResolvedTheme>(() =>
    getSystemTheme(),
  );
  const [startupTab, setStartupTab] = useState<StartupTabId>(() =>
    readStartupTab(),
  );

  useEffect(() => {
    const syncStartup = () => setStartupTab(readStartupTab());
    window.addEventListener(STARTUP_TAB_CHANGE_EVENT, syncStartup);
    return () =>
      window.removeEventListener(STARTUP_TAB_CHANGE_EVENT, syncStartup);
  }, []);

  useEffect(() => {
    const sync = () => setSystemResolved(getSystemTheme());
    window.addEventListener(APPEARANCE_CHANGE_EVENT, sync);
    const mql =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    if (mql && typeof mql.addEventListener === "function") {
      mql.addEventListener("change", sync);
    }
    return () => {
      window.removeEventListener(APPEARANCE_CHANGE_EVENT, sync);
      if (mql && typeof mql.removeEventListener === "function") {
        mql.removeEventListener("change", sync);
      }
    };
  }, []);

  const themeDescription =
    theme === "system"
      ? `Matches your device automatically (currently ${systemResolved === "dark" ? "Dark" : "Light"}).`
      : "Choose light paper, low-glare dark mode, or follow your device theme.";

  return (
    <>
      <h1 className="mb-2 font-display text-3xl font-semibold">Appearance</h1>
      <p className="mb-8 text-sm leading-6 text-ink-3">
        Theme and typography apply across the full dashboard.
      </p>
      <div className="flex flex-col gap-3">
        <SettingRow
          icon={
            theme === "dark" ? (
              <Moon size={16} />
            ) : theme === "light" ? (
              <Sun size={16} />
            ) : (
              <Monitor size={16} />
            )
          }
          title="Theme"
          description={themeDescription}
        >
          <div
            role="radiogroup"
            aria-label="Theme preference"
            data-testid="theme-segmented-control"
            className="inline-flex items-center gap-0.5 rounded-xl border border-rule bg-paper-2 p-1"
          >
            {THEME_MODES.map(({ value, label, icon: Icon }) => {
              const selected = theme === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`theme-option-${value}`}
                  onClick={() => setTheme(value)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-all ${
                    selected
                      ? "bg-paper text-ink shadow-paper-1"
                      : "text-ink-3 hover:text-ink"
                  }`}
                >
                  <Icon size={13} />
                  {label}
                </button>
              );
            })}
          </div>
        </SettingRow>
        <SettingRow
          icon={<Type size={16} />}
          title="Typography"
          description="Choose the type system used throughout the application."
        >
          <Select
            value={typography}
            onValueChange={(value) => setTypography(value as TypographyChoice)}
          >
            <SelectTrigger className="w-[190px]">
              <SelectValue placeholder="Typography" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {(Object.keys(TYPOGRAPHY_OPTIONS) as TypographyChoice[]).map(
                  (key) => (
                    <SelectItem key={key} value={key}>
                      {TYPOGRAPHY_OPTIONS[key].label}
                    </SelectItem>
                  ),
                )}
              </SelectGroup>
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow
          icon={<Home size={16} />}
          title="Startup tab"
          description="Choose which view opens first whenever you launch Marginalia."
        >
          <Select
            value={startupTab}
            onValueChange={(value) => {
              const saved = saveStartupTab(value as StartupTabId);
              setStartupTab(saved);
            }}
          >
            <SelectTrigger
              className="w-[190px]"
              data-testid="startup-tab-select"
            >
              <SelectValue placeholder="Startup tab" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {STARTUP_TAB_OPTIONS.map((opt) => (
                  <SelectItem key={opt.id} value={opt.id}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </SettingRow>
      </div>
    </>
  );
}
