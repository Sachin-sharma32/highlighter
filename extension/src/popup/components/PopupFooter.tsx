import { BookOpen, Download, PanelRight, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface PopupFooterProps {
  onOpenDashboard: () => void;
  onExport: () => void;
  onOpenSidePanel: () => void;
  onRefresh: () => void;
  exportDisabled?: boolean;
}

export function PopupFooter({
  onOpenDashboard,
  onExport,
  onOpenSidePanel,
  onRefresh,
  exportDisabled = false,
}: PopupFooterProps) {
  return (
    <div className="flex gap-1.5 border-t border-rule bg-paper-2 p-2.5">
      <Button
        onClick={onOpenSidePanel}
        title="Open Reading Companion side panel (Alt+M)"
        className="h-[34px] flex-1 text-xs"
      >
        <PanelRight size={12} data-icon="inline-start" />
        Companion
      </Button>
      <Button
        onClick={onOpenDashboard}
        title="Open Marginalia Dashboard"
        variant="outline"
        size="icon"
      >
        <BookOpen size={12} />
      </Button>
      <Button
        onClick={onExport}
        disabled={exportDisabled}
        title={
          exportDisabled
            ? "Switch to a highlights tab to export Markdown"
            : "Export as Markdown"
        }
        variant="outline"
        size="icon"
      >
        <Download size={12} />
      </Button>
      <Button onClick={onRefresh} title="Refresh" variant="outline" size="icon">
        <RefreshCw size={12} />
      </Button>
    </div>
  );
}
