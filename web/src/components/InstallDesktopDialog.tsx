import { useEffect } from "react";
import {
  Copy,
  Download,
  Layers,
  MonitorDown,
  PanelTop,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { useAppStore } from "@/store";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  getDesktopDownloadUrl,
  isDesktopApp,
  isWindowsClient,
} from "@/lib/desktop";

const LOCAL_BUILD_COMMAND = "pnpm.cmd run build:desktop";

const HIGHLIGHTS = [
  {
    icon: Zap,
    title: "Lightweight native shell",
    description:
      "Built on Tauri v2 and Windows WebView2 for fast startup and low memory.",
  },
  {
    icon: PanelTop,
    title: "System tray & single window",
    description:
      "Keep Marginalia tucked in your Windows tray and summon it instantly.",
  },
  {
    icon: Layers,
    title: "Ready for native workflows",
    description:
      "Foundation for global capture, OCR, always-on-top HUD, and offline TTS.",
  },
] as const;

export function InstallDesktopDialog() {
  const { installDesktopModalOpen, setInstallDesktopModalOpen } = useAppStore();
  const downloadUrl = getDesktopDownloadUrl();
  const onWindows = isWindowsClient();
  const runningInDesktop = isDesktopApp();

  useEffect(() => {
    if (runningInDesktop) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("install-desktop") === "1") {
      setInstallDesktopModalOpen(true);
      params.delete("install-desktop");
      const next =
        window.location.pathname +
        (params.toString() ? `?${params.toString()}` : "") +
        window.location.hash;
      window.history.replaceState(null, "", next);
    }
  }, [runningInDesktop, setInstallDesktopModalOpen]);

  function handleDownload() {
    window.open(downloadUrl, "_blank", "noopener,noreferrer");
  }

  function handleCopyBuildCommand() {
    void navigator.clipboard.writeText(LOCAL_BUILD_COMMAND);
    toast.success("Copied build command");
  }

  return (
    <Dialog
      open={installDesktopModalOpen}
      onOpenChange={setInstallDesktopModalOpen}
    >
      <DialogContent
        data-testid="install-desktop-dialog"
        className="max-w-[500px] gap-5 bg-paper p-7"
      >
        <DialogHeader className="flex-row items-center gap-3 space-y-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rule bg-paper-2">
            <MonitorDown size={16} className="text-ink-2" />
          </div>
          <div className="text-left">
            <DialogTitle className="m-0 font-display text-[20px] font-medium tracking-tight text-ink">
              Install Marginalia for Windows
            </DialogTitle>
            <p className="m-0 text-xs text-ink-4">
              Native desktop app · Windows 10 &amp; 11 (64-bit)
            </p>
          </div>
        </DialogHeader>

        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
          {HIGHLIGHTS.map(({ icon: Icon, title, description }) => (
            <li
              key={title}
              className="flex items-start gap-3 rounded-lg border border-rule bg-paper-2/60 px-3 py-2.5"
            >
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-rule bg-paper text-accent-2">
                <Icon size={12} />
              </span>
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-ink">
                  {title}
                </div>
                <p className="m-0 mt-0.5 text-[11.5px] leading-relaxed text-ink-3">
                  {description}
                </p>
              </div>
            </li>
          ))}
        </ul>

        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              type="button"
              onClick={handleDownload}
              data-testid="desktop-download-button"
              className="h-[36px] gap-2 rounded-lg bg-ink px-4 text-[13px] text-paper hover:bg-ink-2"
            >
              <Download size={13} />
              Download for Windows
            </Button>
            <span className="font-mono text-[10.5px] text-ink-4">
              {onWindows
                ? ".exe (NSIS) / .msi installer"
                : "Windows 10/11 required"}
            </span>
          </div>

          <div className="rounded-lg border border-dashed border-rule bg-paper-2/50 px-3 py-2.5">
            <div className="mb-1 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
              Or build locally from source
            </div>
            <div className="flex items-center justify-between gap-2">
              <code className="truncate font-mono text-[11.5px] text-ink-2">
                {LOCAL_BUILD_COMMAND}
              </code>
              <button
                type="button"
                onClick={handleCopyBuildCommand}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 font-mono text-[10px] text-ink-3 transition-colors hover:border-rule-2 hover:text-ink"
              >
                <Copy size={10} />
                Copy
              </button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
