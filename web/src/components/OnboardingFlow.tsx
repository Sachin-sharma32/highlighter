import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  BookMarked,
  BookOpen,
  Check,
  CheckSquare,
  Compass,
  Highlighter,
  NotebookPen,
  Sparkles,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { BrandMark } from "@/components/BrandMark";
import { useAppStore } from "@/store";
import { isDesktopApp } from "@/lib/desktop";
import {
  hasCompletedOnboarding,
  markOnboardingCompleted,
} from "@/lib/featureAtlas";
import {
  readStartupTab,
  saveStartupTab,
  STARTUP_TAB_OPTIONS,
  startupTabPath,
  type StartupTabId,
} from "@/lib/startupTab";
import { cn } from "@/lib/utils";

function tabIcon(id: StartupTabId) {
  switch (id) {
    case "notes":
      return NotebookPen;
    case "highlights":
      return BookOpen;
    case "inbox":
      return Highlighter;
    case "books":
      return BookMarked;
    case "tasks":
      return CheckSquare;
    case "review":
      return Sparkles;
  }
}

export function OnboardingFlow() {
  const navigate = useNavigate();
  const desktop = isDesktopApp();
  const { onboardingOpen, setOnboardingOpen, setFeatureAtlasOpen } =
    useAppStore();
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [chosenTab, setChosenTab] = useState<StartupTabId>(() =>
    readStartupTab(),
  );

  // Auto-open once for brand-new users (skipped automatically in automated
  // Playwright/WebDriver sessions so E2E specs are never obstructed).
  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.webdriver) return;
    if (!hasCompletedOnboarding()) {
      setOnboardingOpen(true);
    }
  }, [setOnboardingOpen]);

  function handleOpenChange(open: boolean) {
    if (!open) {
      markOnboardingCompleted();
      setStep(0);
    }
    setOnboardingOpen(open);
  }

  function finishOnboarding(openAtlas = false) {
    saveStartupTab(chosenTab);
    markOnboardingCompleted();
    setOnboardingOpen(false);
    setStep(0);
    navigate(startupTabPath(chosenTab), { replace: true });
    if (openAtlas) {
      setFeatureAtlasOpen(true);
    }
  }

  return (
    <Dialog open={onboardingOpen} onOpenChange={handleOpenChange}>
      <DialogContent
        data-testid="onboarding-dialog"
        className="w-[calc(100vw-24px)] max-w-[600px] gap-0 overflow-hidden bg-paper p-0 font-ui"
      >
        <DialogTitle className="sr-only">Welcome to Marginalia</DialogTitle>
        <DialogDescription className="sr-only">
          Quick interactive setup for your Marginalia workspace.
        </DialogDescription>

        {/* Top progress dots */}
        <div className="flex items-center justify-between border-b border-rule bg-paper-2/60 px-6 py-3">
          <div className="flex items-center gap-2">
            <BrandMark size={22} />
            <span className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-3">
              Getting Started · Step {step + 1} of 3
            </span>
          </div>
          <div className="flex items-center gap-1.5 pr-6">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className={cn(
                  "h-1.5 rounded-full transition-all",
                  i === step ? "w-6 bg-accent" : "w-1.5 bg-rule-2",
                )}
              />
            ))}
          </div>
        </div>

        <div className="px-6 py-6">
          {step === 0 && (
            <div className="space-y-5">
              <div className="flex items-center gap-3.5">
                <BrandMark size={48} className="shrink-0" />
                <div>
                  <h2 className="m-0 font-display text-2xl font-medium text-ink">
                    Welcome to Marginalia
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-ink-3">
                    Your quiet studio for capturing ideas, reading deeply, and
                    turning marginal notes into lasting memory.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {[
                  {
                    title: "Capture anywhere",
                    desc: "Web highlights, YouTube clips, Screen Snip OCR, and global selection capture.",
                  },
                  {
                    title: "Write, draw & listen",
                    desc: "Rich notes with version history, Excalidraw whiteboards, e-books & local AI voices.",
                  },
                  {
                    title: "Remember & stay in flow",
                    desc: "Anki FSRS flashcards, floating Pomodoro HUD, offline SQLite & Local AI.",
                  },
                ].map((pillar) => (
                  <div
                    key={pillar.title}
                    className="rounded-lg border border-rule bg-paper-2/60 p-3.5"
                  >
                    <div className="text-xs font-semibold text-ink">
                      {pillar.title}
                    </div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-ink-3">
                      {pillar.desc}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div>
                <h2 className="m-0 font-display text-xl font-medium text-ink">
                  Where should Marginalia open first?
                </h2>
                <p className="mt-1 text-xs text-ink-3">
                  Pick your default startup tab — you can change this anytime in{" "}
                  <strong className="text-ink-2">Settings → Appearance</strong>.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {STARTUP_TAB_OPTIONS.map((opt) => {
                  const Icon = tabIcon(opt.id);
                  const active = chosenTab === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setChosenTab(opt.id);
                        saveStartupTab(opt.id);
                      }}
                      className={cn(
                        "relative flex flex-col gap-1.5 rounded-lg border p-3 text-left transition-all",
                        active
                          ? "border-accent bg-accent-tint/70 text-ink shadow-paper-1"
                          : "border-rule bg-paper-2/50 text-ink-2 hover:border-rule-2 hover:bg-paper-2",
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <Icon
                          size={15}
                          className={active ? "text-accent-2" : "text-ink-4"}
                        />
                        {active && (
                          <Check size={13} className="text-accent-2" />
                        )}
                      </div>
                      <div className="text-xs font-semibold text-ink">
                        {opt.label}
                      </div>
                      <div className="line-clamp-2 text-[10.5px] leading-snug text-ink-3">
                        {opt.description}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div>
                <h2 className="m-0 font-display text-xl font-medium text-ink">
                  Handy power moves to remember
                </h2>
                <p className="mt-1 text-xs text-ink-3">
                  You can always revisit every feature interactively via{" "}
                  <strong className="text-ink-2">Explore Features</strong> at
                  the bottom of the left sidebar.
                </p>
              </div>

              <div className="space-y-2">
                {[
                  {
                    keys: ["Ctrl+K"],
                    label: "Instant Command Palette & library search",
                  },
                  {
                    keys: ["Ctrl+Enter", "Ctrl+Shift+Enter"],
                    label:
                      "Insert a clean line below or above from anywhere in a paragraph",
                  },
                  ...(desktop
                    ? [
                        {
                          keys: ["Ctrl+Shift+H", "Ctrl+Shift+O"],
                          label:
                            "Global text capture & Screen Snip OCR from any Windows app",
                        },
                        {
                          keys: ["Ctrl+Shift+Space", "Ctrl+Shift+R"],
                          label:
                            "Global Spotlight & Micro-Review flashcard popup",
                        },
                      ]
                    : [
                        {
                          keys: ["/"],
                          label:
                            "Slash commands inside Notes for headings, checklists, code & images",
                        },
                      ]),
                ].map((row) => (
                  <div
                    key={row.label}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rule bg-paper-2/60 px-3.5 py-2.5 text-xs"
                  >
                    <span className="text-ink-2">{row.label}</span>
                    <div className="flex items-center gap-1">
                      {row.keys.map((k) => (
                        <kbd
                          key={k}
                          className="rounded border border-rule-2 bg-paper px-1.5 py-0.5 font-mono text-[10px] text-ink"
                        >
                          {k}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="flex items-center justify-between border-t border-rule bg-paper-2/40 px-6 py-3.5">
          {step === 0 ? (
            <button
              type="button"
              onClick={() => handleOpenChange(false)}
              className="text-xs text-ink-4 transition-colors hover:text-ink"
            >
              Skip for now
            </button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setStep((s) => (s > 0 ? ((s - 1) as 0 | 1) : 0))}
              className="h-8 gap-1 text-xs"
            >
              <ArrowLeft size={12} />
              Back
            </Button>
          )}

          {step < 2 ? (
            <Button
              type="button"
              size="sm"
              onClick={() => setStep((s) => (s + 1) as 1 | 2)}
              className="h-8 gap-1.5 bg-ink text-xs text-paper hover:bg-ink-2"
            >
              Continue
              <ArrowRight size={12} />
            </Button>
          ) : (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => finishOnboarding(true)}
                className="h-8 gap-1.5 text-xs"
              >
                <Compass size={12} />
                Open Feature Atlas
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => finishOnboarding(false)}
                className="h-8 gap-1.5 bg-ink text-xs text-paper hover:bg-ink-2"
              >
                Start using Marginalia
                <ArrowRight size={12} />
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
