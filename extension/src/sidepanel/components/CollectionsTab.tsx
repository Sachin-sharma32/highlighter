import { Folder } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Collection, Highlight } from "../types";
import { EmptyState } from "./EmptyState";
import { HighlightRow } from "./HighlightRow";

interface CollectionsTabProps {
  collections: Collection[];
  highlights: Highlight[];
  onRowClick: (h: Highlight) => void;
  onDelete: (h: Highlight) => void;
  selectedCollection: string | null;
  setSelectedCollection: (c: string | null) => void;
}

function inCollection(h: Highlight, colId: string): boolean {
  if (h.collectionId === colId) return true;
  return Array.isArray(h.collectionIds) && h.collectionIds.includes(colId);
}

function isUncollected(h: Highlight): boolean {
  return !h.collectionId && (!h.collectionIds || h.collectionIds.length === 0);
}

export function CollectionsTab({
  collections,
  highlights,
  onRowClick,
  onDelete,
  selectedCollection,
  setSelectedCollection,
}: CollectionsTabProps) {
  const filtered = selectedCollection
    ? highlights.filter((h) => inCollection(h, selectedCollection))
    : highlights;

  const uncollected = highlights.filter(isUncollected);

  const visible = selectedCollection === "__inbox__" ? uncollected : filtered;

  return (
    <div className="w-full">
      <div className="w-full border-b border-rule px-4 py-2.5">
        <div className="flex w-full min-w-0 items-center gap-2">
          <Folder size={12} className="shrink-0 text-ink-4" />
          <Select
            value={selectedCollection ?? "__all__"}
            onValueChange={(val) =>
              setSelectedCollection(val === "__all__" ? null : val)
            }
          >
            <SelectTrigger className="h-8 min-w-0 flex-1 cursor-pointer border-none bg-transparent px-0 font-mono text-xs text-ink shadow-none outline-none focus:ring-0">
              <SelectValue placeholder="All highlights" />
            </SelectTrigger>
            <SelectContent className="bg-paper">
              <SelectItem value="__all__">
                All highlights ({highlights.length})
              </SelectItem>
              <SelectItem value="__inbox__">
                Inbox ({uncollected.length})
              </SelectItem>
              {collections.map((c) => {
                const count = highlights.filter((h) =>
                  inCollection(h, c._id),
                ).length;
                return (
                  <SelectItem key={c._id} value={c._id}>
                    {c.name} ({count})
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          text="No highlights in this collection."
          sub="Assign highlights to a collection from the edit panel."
        />
      ) : (
        visible.map((highlight) => (
          <HighlightRow
            key={highlight._id}
            highlight={highlight}
            variant="compact"
            className="border-b border-rule"
            onClick={onRowClick}
            onDelete={onDelete}
          />
        ))
      )}
    </div>
  );
}
