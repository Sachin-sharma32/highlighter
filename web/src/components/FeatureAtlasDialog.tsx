import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  BookMarked,
  CheckCircle2,
  Compass,
  Cpu,
  History,
  Highlighter,
  Layers,
  Mic,
  NotebookPen,
  PenTool,
  Plug,
  RotateCcw,
  ScanText,
  Search,
  Sparkles,
  Timer,
  WifiOff,
  X,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BrandMark } from "@/components/BrandMark";
import { useAppStore } from "@/store";
import {
  getDesktopShortcuts,
  isDesktopApp,
  openDesktopMicroReview,
  openDesktopSpotlight,
  startScreenSnip,
  toggleDesktopFocusHud,
  type DesktopShortcuts,
} from "@/lib/desktop";
import { DEFAULT_DESKTOP_SHORTCUTS } from "@/lib/desktopShortcuts";
import {
  FEATURE_ATLAS_CHANGE_EVENT,
  FEATURE_CATALOG,
  FEATURE_CATEGORIES,
  markFeatureExplored,
  readExploredFeatureIds,
  type FeatureActionKind,
  type FeatureAtlasItem,
  type FeatureCategory,
} from "@/lib/featureAtlas";
import { cn } from "@/lib/utils";

function featureIcon(id: string) {
  switch (id) {
    case "web-highlights":
      return Highlighter;
    case "global-capture":
      return Sparkles;
    case "screen-ocr":
      return ScanText;
    case "spotlight":
      return Search;
    case "rich-editor":
      return NotebookPen;
    case "version-history":
      return History;
    case "whiteboards-ink":
      return PenTool;
    case "ebooks":
      return BookMarked;
    case "local-tts":
      return Mic;
    case "flashcards-anki":
      return Layers;
    case "micro-review":
      return Layers;
    case "focus-hud":
      return Timer;
    case "ask-marginalia":
      return Cpu;
    case "offline-sqlite":
      return WifiOff;
    case "mcp-deeplinks":
      return Plug;
    default:
      return Compass;
  }
}

export function FeatureAtlasDialog() {
  const navigate = useNavigate();
  const desktop = isDesktopApp();
  const {
    featureAtlasOpen,
    setFeatureAtlasOpen,
    setOnboardingOpen,
    setAiDialogOpen,
    setCommandPaletteOpen,
    setConnectExtensionModalOpen,
    openSettings,
  } = useAppStore();

  const [category, setCategory] = useState<FeatureCategory | "all">("all");
  const [query, setQuery] = useState("");
  const [explored, setExplored] = useState<string[]>(() =>
    readExploredFeatureIds(),
  );
  const [shortcuts, setShortcuts] = useState<DesktopShortcuts>(
    DEFAULT_DESKTOP_SHORTCUTS,
  );

  useEffect(() => {
    const sync = () => setExplored(readExploredFeatureIds());
    window.addEventListener(FEATURE_ATLAS_CHANGE_EVENT, sync);
    return () => window.removeEventListener(FEATURE_ATLAS_CHANGE_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!featureAtlasOpen || !desktop) return;
    let active = true;
    void getDesktopShortcuts().then((loaded) => {
      if (active && loaded) setShortcuts(loaded);
    });
    return () => {
      active = false;
    };
  }, [desktop, featureAtlasOpen]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return FEATURE_CATALOG.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (!needle) return true;
      return (
        item.title.toLowerCase().includes(needle) ||
        item.tagline.toLowerCase().includes(needle) ||
        item.platforms.some((p) => p.includes(needle))
      );
    });
  }, [category, query]);

  const exploredCount = FEATURE_CATALOG.filter((f) =>
    explored.includes(f.id),
  ).length;
  const progressPct = Math.round(
    (exploredCount / FEATURE_CATALOG.length) * 100,
  );

  function executeAction(action: FeatureActionKind) {
    setFeatureAtlasOpen(false);
    switch (action) {
      case "route-notes":
        navigate("/notes");
        break;
      case "route-books":
        navigate("/books");
        break;
      case "route-tasks":
        navigate("/tasks");
        break;
      case "route-review":
        navigate("/review");
        break;
      case "route-inbox":
        navigate("/inbox");
        break;
      case "open-ask-ai":
        setAiDialogOpen(true);
        break;
      case "open-command-palette":
        setCommandPaletteOpen(true);
        break;
      case "open-connect-extension":
        setConnectExtensionModalOpen(true);
        break;
      case "open-settings-voice":
        openSettings("voice");
        break;
      case "open-settings-ai":
        openSettings("ai");
        break;
      case "open-settings-account":
        openSettings("account");
        break;
      case "open-settings-notifications":
        openSettings("notifications");
        break;
      case "open-settings-appearance":
        openSettings("appearance");
        break;
      case "desktop-snip":
        void startScreenSnip();
        break;
      case "desktop-spotlight":
        void openDesktopSpotlight();
        break;
      case "desktop-micro-review":
        void openDesktopMicroReview();
        break;
      case "desktop-focus-hud":
        void toggleDesktopFocusHud();
        break;
    }
  }

  function handleTryFeature(item: FeatureAtlasItem) {
    const next = markFeatureExplored(item.id);
    setExplored(next);
    const chosenAction =
      desktop && item.desktopAction ? item.desktopAction : item.action;
    executeAction(chosenAction);
  }

  return (
    <Dialog open={featureAtlasOpen} onOpenChange={setFeatureAtlasOpen}>
      <DialogContent
        data-testid="feature-atlas-dialog"
        className="flex h-[min(86vh,760px)] w-[calc(100vw-24px)] max-w-5xl flex-col gap-0 overflow-hidden bg-paper p-0 font-ui"
      >
        {/* Header with live discovery progress */}
        <DialogHeader className="shrink-0 border-b border-rule bg-paper-2/60 px-6 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4 pr-7">
            <div className="flex items-center gap-3">
              <BrandMark size={34} />
              <div>
                <DialogTitle className="font-display text-xl font-medium text-ink">
                  Marginalia Feature Atlas
                </DialogTitle>
                <DialogDescription className="mt-0.5 text-xs text-ink-3">
                  Interactive field guide to every web, extension, and Windows
                  desktop superpower — click any card to jump right in.
                </DialogDescription>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex flex-col items-end gap-1">
                <span className="font-mono text-[10.5px] text-ink-3">
                  <strong className="text-ink">{exploredCount}</strong> /{" "}
                  {FEATURE_CATALOG.length} explored
                </span>
                <div className="h-1.5 w-28 overflow-hidden rounded-full bg-paper-3">
                  <div
                    className="h-full rounded-full bg-accent transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setFeatureAtlasOpen(false);
                  setOnboardingOpen(true);
                }}
                className="h-8 gap-1.5 text-xs"
              >
                <RotateCcw size={12} />
                Onboarding
              </Button>
            </div>
          </div>
        </DialogHeader>

        {/* Search + Category Filter Bar */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-rule px-6 py-3">
          <div className="relative min-w-[200px] flex-1">
            <Search
              size={13}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-4"
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a feature (OCR, Ollama, Anki, TTS, shortcuts, offline…)"
              className="h-8 bg-paper-2/60 pl-8 pr-7 text-xs"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-4 hover:text-ink"
              >
                <X size={12} />
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {FEATURE_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={cn(
                  "h-7 rounded-md border px-2.5 text-[11px] font-medium transition-colors",
                  category === cat.id
                    ? "border-accent/50 bg-accent-tint text-ink"
                    : "border-rule bg-paper text-ink-3 hover:text-ink",
                )}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>

        {/* Interactive Bento Grid */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {filtered.length === 0 ? (
            <div className="py-16 text-center text-xs text-ink-4">
              No features match “{query}”. Try searching for OCR, voice,
              offline, or notes.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((item) => {
                const Icon = featureIcon(item.id);
                const isExplored = explored.includes(item.id);
                const shortcutChips: string[] = [];
                if (item.shortcutKey) {
                  shortcutChips.push(shortcuts[item.shortcutKey]);
                }
                if (item.staticShortcuts) {
                  shortcutChips.push(...item.staticShortcuts);
                }
                const ctaLabel =
                  desktop && item.desktopActionLabel
                    ? item.desktopActionLabel
                    : item.actionLabel;

                return (
                  <div
                    key={item.id}
                    className={cn(
                      "group flex flex-col justify-between gap-3 rounded-lg border p-4 transition-all duration-150",
                      isExplored
                        ? "border-rule bg-paper-2/40 hover:border-rule-2"
                        : "border-rule bg-paper hover:border-accent/45 hover:shadow-paper-1",
                    )}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-rule bg-paper-2 text-accent-2">
                          <Icon size={15} />
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          {item.platforms.map((platform) => (
                            <span
                              key={platform}
                              className={cn(
                                "rounded px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-wider",
                                platform === "desktop"
                                  ? "bg-accent-tint text-accent-2"
                                  : "bg-paper-2 text-ink-4",
                              )}
                            >
                              {platform}
                            </span>
                          ))}
                          {isExplored && (
                            <CheckCircle2
                              size={13}
                              className="ml-0.5 text-emerald-600 dark:text-emerald-400"
                              aria-label="Explored"
                            />
                          )}
                        </div>
                      </div>

                      <h3 className="m-0 font-display text-[15px] font-medium leading-snug text-ink">
                        {item.title}
                      </h3>
                      <p className="m-0 text-xs leading-relaxed text-ink-3">
                        {item.tagline}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule/70 pt-2.5">
                      <div className="flex flex-wrap items-center gap-1">
                        {shortcutChips.map((chip) => (
                          <kbd
                            key={chip}
                            className="rounded border border-rule-2 bg-paper-2 px-1.5 py-0.5 font-mono text-[9.5px] text-ink-2"
                          >
                            {chip}
                          </kbd>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleTryFeature(item)}
                        className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium text-accent-2 transition-colors hover:bg-accent-tint hover:text-ink"
                      >
                        <span>{ctaLabel}</span>
                        <ArrowRight size={11} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
