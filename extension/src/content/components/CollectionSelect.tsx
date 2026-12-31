import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
} from "@/components/ui/dropdown-menu";
import { ChevronDown, Folder } from "lucide-react";
import type { Collection } from "../settings";

interface Props {
  collections: Collection[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  container: HTMLElement;
}

export function CollectionSelect({
  collections,
  selectedIds,
  onChange,
  container,
}: Props) {
  const toggle = (id: string) => {
    if (selectedIds.includes(id)) {
      onChange(selectedIds.filter((x) => x !== id));
    } else {
      onChange([...selectedIds, id]);
    }
  };

  const selectedCount = selectedIds.length;
  const label =
    selectedCount === 0
      ? "Inbox"
      : selectedCount === 1
        ? collections.find((c) => c._id === selectedIds[0])?.name ||
          "1 collection"
        : `${selectedCount} collections`;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="inline-flex h-[24px] max-w-full items-center gap-1.5 rounded-md border border-rule bg-paper px-2 text-[11px] font-medium text-ink-2 outline-none transition-colors hover:border-rule-2 hover:bg-paper-2 hover:text-ink">
        <Folder size={11} className="shrink-0 text-ink-4" />
        <span className="max-w-[160px] truncate">{label}</span>
        <ChevronDown size={11} className="shrink-0 text-ink-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        container={container}
        align="start"
        className="w-[196px] rounded-lg border-rule bg-paper p-1 shadow-lg"
      >
        {collections.length === 0 ? (
          <div className="px-2 py-1.5 text-[11px] text-ink-4">
            No collections yet
          </div>
        ) : (
          collections.map((c) => (
            <DropdownMenuCheckboxItem
              key={c._id}
              checked={selectedIds.includes(c._id)}
              onCheckedChange={() => toggle(c._id)}
              className="rounded-md text-xs text-ink-2 focus:bg-paper-2 focus:text-ink"
            >
              {c.name}
            </DropdownMenuCheckboxItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
