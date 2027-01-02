export type AppTheme = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";
export type TypographyChoice =
  | "editorial"
  | "classic"
  | "literary"
  | "modern"
  | "mono";

export const THEME_COLOR_LIGHT = "#faf8f3";
export const THEME_COLOR_DARK = "#1c1916";
export const APPEARANCE_CHANGE_EVENT = "marginalia:appearance-change";

export const TYPOGRAPHY_OPTIONS: Record<
  TypographyChoice,
  { label: string; display: string; ui: string; quote: string }
> = {
  editorial: {
    label: "Editorial",
    display: '"Fraunces", Georgia, serif',
    ui: '"Inter", -apple-system, sans-serif',
    quote: '"Fraunces", Georgia, serif',
  },
  classic: {
    label: "Classic serif",
    display: '"Source Serif 4", Georgia, serif',
    ui: '"Inter", -apple-system, sans-serif',
    quote: '"Source Serif 4", Georgia, serif',
  },
  literary: {
    label: "Literary",
    display: '"Lora", Georgia, serif',
    ui: '"Nunito Sans", -apple-system, sans-serif',
    quote: '"Lora", Georgia, serif',
  },
  modern: {
    label: "Modern",
    display: '"IBM Plex Sans", "Inter", sans-serif',
    ui: '"IBM Plex Sans", "Inter", sans-serif',
    quote: '"Source Serif 4", Georgia, serif',
  },
  mono: {
    label: "Mono study",
    display: '"JetBrains Mono", ui-monospace, monospace',
    ui: '"JetBrains Mono", ui-monospace, monospace',
    quote: '"JetBrains Mono", ui-monospace, monospace',
  },
};

const VALID_THEMES = new Set<AppTheme>(["light", "dark", "system"]);
const VALID_TYPOGRAPHIES = new Set<TypographyChoice>([
  "editorial",
  "classic",
  "literary",
  "modern",
  "mono",
]);

export function getSystemTheme(): ResolvedTheme {
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function"
  ) {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return "light";
}

export function resolveTheme(
  theme: AppTheme,
  systemTheme?: ResolvedTheme,
): ResolvedTheme {
  if (theme === "system") {
    return systemTheme ?? getSystemTheme();
  }
  return theme;
}

export function readStoredAppearance(): {
  theme: AppTheme;
  typography: TypographyChoice;
} {
  try {
    const rawTheme = localStorage.getItem("marginalia.theme");
    const rawTypography = localStorage.getItem("marginalia.typography");
    const theme: AppTheme =
      rawTheme && VALID_THEMES.has(rawTheme as AppTheme)
        ? (rawTheme as AppTheme)
        : "system";
    const typography: TypographyChoice =
      rawTypography && VALID_TYPOGRAPHIES.has(rawTypography as TypographyChoice)
        ? (rawTypography as TypographyChoice)
        : "editorial";
    return { theme, typography };
  } catch {
    return { theme: "system", typography: "editorial" };
  }
}

export function safeWriteAppearance(
  theme: AppTheme,
  typography: TypographyChoice,
) {
  try {
    localStorage.setItem("marginalia.theme", theme);
    localStorage.setItem("marginalia.typography", typography);
  } catch {
    // Storage unavailable (e.g. strict private browsing).
  }
}

export function applyAppearanceSettings(
  theme: AppTheme,
  typography: TypographyChoice,
): ResolvedTheme {
  const root = document.documentElement;
  const resolved = resolveTheme(theme);
  const type = TYPOGRAPHY_OPTIONS[typography] ?? TYPOGRAPHY_OPTIONS.editorial;

  root.dataset.theme = resolved;
  root.dataset.themePreference = theme;
  root.classList.toggle("dark", resolved === "dark");
  root.style.colorScheme = resolved;
  root.style.setProperty("--font-display", type.display);
  root.style.setProperty("--font-ui", type.ui);
  root.style.setProperty("--font-quote", type.quote);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute(
      "content",
      resolved === "dark" ? THEME_COLOR_DARK : THEME_COLOR_LIGHT,
    );
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(APPEARANCE_CHANGE_EVENT, {
        detail: { theme, resolved, typography },
      }),
    );
  }

  return resolved;
}

/**
 * Watches OS/device color-scheme changes and re-applies the active theme live
 * whenever the user's preference is set to `"system"`.
 */
export function watchSystemTheme(): () => void {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return () => {};
  }

  const mql = window.matchMedia("(prefers-color-scheme: dark)");
  const handleChange = () => {
    const current = readStoredAppearance();
    if (current.theme === "system") {
      applyAppearanceSettings("system", current.typography);
    }
  };

  if (typeof mql.addEventListener === "function") {
    mql.addEventListener("change", handleChange);
    return () => mql.removeEventListener("change", handleChange);
  }
  // Legacy Safari/WebView fallback
  if (typeof mql.addListener === "function") {
    mql.addListener(handleChange);
    return () => mql.removeListener(handleChange);
  }
  return () => {};
}
