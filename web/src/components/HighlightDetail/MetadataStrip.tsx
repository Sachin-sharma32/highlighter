import { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  Plus,
  X,
} from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/useIsMobile";
import { IosSheet } from "@/components/mobile/IosSheet";
import { IosInsetGroup, IosInsetRow } from "@/components/mobile/IosInsetGroup";
import { cn } from "@/lib/utils";
import { COLORS, HL_COLORS, type Collection, type HighlightColor } from "./lib";
import type { Id } from "../../../../convex/_generated/dataModel";

export function MetadataStrip({
  color,
  collectionId,
  collections,
  tags,
  activeTag,
  onColorChange,
  onCollectionChange,
  onSelectTag,
  onAddTag,
  onRemoveTag,
}: {
  color: HighlightColor;
  collectionId: Id<"collections"> | undefined;
  collections: Collection[];
  tags: string[];
  activeTag?: string | null;
  onColorChange: (color: HighlightColor) => void;
  onCollectionChange: (value: string) => void;
  onSelectTag?: (tag: string) => void;
  onAddTag: (tag: string) => void | Promise<void>;
  onRemoveTag: (tag: string) => void | Promise<void>;
}) {
  const isMobile = useIsMobile();
  const [addingTag, setAddingTag] = useState(false);
  const [newTag, setNewTag] = useState("");
  const [collectionOpen, setCollectionOpen] = useState(false);

  const currentCollection = collections.find((c) => c._id === collectionId);
  const collectionLabel = currentCollection?.name ?? "Inbox";

  async function commitTag() {
    const tag = newTag.trim().replace(/^#/, "").replace(/\s+/g, "-");
    if (tag) await onAddTag(tag);
    setNewTag("");
    setAddingTag(false);
  }

  if (isMobile) {
    return (
      <div className="space-y-4">
        {/* Generous 32px color pigment swatches inside 44px touch targets */}
        <div className="flex items-center justify-between gap-3">
          <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-ink-4">
            Pigment
          </span>
          <div className="flex items-center gap-1.5">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => onColorChange(c)}
                data-testid={`highlight-color-${c}`}
                aria-label={`Highlight color ${c}`}
                className="ios-chrome flex h-10 w-10 items-center justify-center rounded-full active:scale-90"
              >
                <span
                  style={{ background: HL_COLORS[c] }}
                  className={cn(
                    "h-7 w-7 rounded-full transition-transform",
                    color === c
                      ? "scale-110 ring-2 ring-ink ring-offset-2 ring-offset-[var(--ios-grouped-card)]"
                      : "ring-1 ring-black/10",
                  )}
                />
              </button>
            ))}
          </div>
        </div>

        <div className="h-[0.5px] bg-[var(--ios-hairline)]" />

        {/* Collection disclosure row → iOS Bottom Sheet */}
        <button
          type="button"
          onClick={() => setCollectionOpen(true)}
          className="ios-chrome flex min-h-[38px] w-full items-center justify-between gap-3 text-left active:opacity-65"
        >
          <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-ink-4">
            Collection
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-[14.5px] font-medium text-ink">
            <Folder size={14} className="shrink-0 text-accent-2" />
            <span className="max-w-[190px] truncate">{collectionLabel}</span>
            <ChevronRight size={15} className="shrink-0 text-ink-4" />
          </span>
        </button>

        <div className="h-[0.5px] bg-[var(--ios-hairline)]" />

        {/* Tags */}
        <div className="space-y-2">
          <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-ink-4">
            Tags
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {tags.map((tag) => (
              <span
                key={tag}
                className={cn(
                  "inline-flex min-h-[34px] items-center gap-1.5 rounded-full border pl-3 pr-2 text-[13.5px] text-ink-2",
                  activeTag === tag
                    ? "border-accent bg-accent-tint"
                    : "border-rule bg-paper-2",
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelectTag?.(tag)}
                  className="text-inherit"
                >
                  #{tag}
                </button>
                <button
                  type="button"
                  onClick={() => void onRemoveTag(tag)}
                  aria-label={`Remove tag ${tag}`}
                  className="flex h-6 w-6 items-center justify-center rounded-full text-ink-4 active:bg-paper"
                >
                  <X size={12} />
                </button>
              </span>
            ))}
            {addingTag ? (
              <input
                autoFocus
                value={newTag}
                onChange={(event) => setNewTag(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void commitTag();
                  if (event.key === "Escape") {
                    setAddingTag(false);
                    setNewTag("");
                  }
                }}
                onBlur={() => {
                  if (newTag) void commitTag();
                  else setAddingTag(false);
                }}
                placeholder="tag name"
                className="h-9 w-32 rounded-full border border-accent bg-accent-tint px-3 text-[16px] text-ink outline-none"
              />
            ) : (
              <button
                type="button"
                onClick={() => setAddingTag(true)}
                className="ios-chrome inline-flex min-h-[34px] items-center gap-1 rounded-full border border-dashed border-rule-2 px-3 text-[13.5px] text-ink-3 active:bg-paper-2"
              >
                <Plus size={13} /> Add tag
              </button>
            )}
          </div>
        </div>

        <IosSheet
          open={collectionOpen}
          onOpenChange={setCollectionOpen}
          title="Move to Collection"
          height="half"
        >
          <div className="p-4">
            <IosInsetGroup>
              <IosInsetRow
                icon={<Folder size={15} />}
                label="Inbox"
                trailing={
                  !collectionId ? (
                    <Check size={17} className="text-accent-2" />
                  ) : null
                }
                showDivider={collections.length > 0}
                onClick={() => {
                  onCollectionChange("inbox");
                  setCollectionOpen(false);
                }}
              />
              {collections.map((col, idx) => (
                <IosInsetRow
                  key={col._id}
                  icon={<Folder size={15} />}
                  label={col.name}
                  trailing={
                    collectionId === col._id ? (
                      <Check size={17} className="text-accent-2" />
                    ) : null
                  }
                  showDivider={idx < collections.length - 1}
                  onClick={() => {
                    onCollectionChange(col._id);
                    setCollectionOpen(false);
                  }}
                />
              ))}
            </IosInsetGroup>
          </div>
        </IosSheet>
      </div>
    );
  }

  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5">
      {/* Color swatches */}
      <div className="flex items-center gap-1">
        {COLORS.map((c) => (
          <button
            key={c}
            onClick={() => onColorChange(c)}
            data-testid={`highlight-color-${c}`}
            title={c}
            style={{ background: HL_COLORS[c] }}
            className={cn(
              "h-4 w-4 rounded-full transition-all duration-150 ease-spring hover:scale-125",
              color === c
                ? "scale-110 ring-1 ring-ink ring-offset-2 ring-offset-paper"
                : "ring-1 ring-[oklch(0%_0_0_/_0.08)]",
            )}
          />
        ))}
      </div>

      <span className="h-3.5 w-px bg-rule" />

      {/* Collection */}
      <Popover open={collectionOpen} onOpenChange={setCollectionOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex h-[22px] items-center gap-1 rounded-md border border-rule bg-paper-2 px-2 text-[11px] text-ink-2 hover:border-ink-4"
          >
            <Folder size={10} className="text-ink-4" />
            <span className="truncate max-w-[140px]">{collectionLabel}</span>
            <ChevronDown size={10} className="text-ink-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-48 p-1">
          <button
            type="button"
            onClick={() => {
              onCollectionChange("inbox");
              setCollectionOpen(false);
            }}
            className={cn(
              "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-paper-2",
              !collectionId && "font-medium text-ink",
            )}
          >
            <Folder size={11} className="text-ink-4" /> Inbox
          </button>
          {collections.map((collection) => (
            <button
              key={collection._id}
              type="button"
              onClick={() => {
                onCollectionChange(collection._id);
                setCollectionOpen(false);
              }}
              className={cn(
                "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-paper-2",
                collectionId === collection._id && "font-medium text-ink",
              )}
            >
              <Folder size={11} className="text-ink-4" />{" "}
              <span className="truncate">{collection.name}</span>
            </button>
          ))}
        </PopoverContent>
      </Popover>

      <span className="h-3.5 w-px bg-rule" />

      {/* Tags */}
      <div className="flex flex-wrap items-center gap-1">
        {tags.map((tag) => (
          <span
            key={tag}
            className={cn(
              "inline-flex h-[22px] items-center gap-1 rounded-md border px-2 text-[11px] text-ink-2",
              activeTag === tag
                ? "border-accent bg-accent-tint"
                : "border-rule bg-paper-2",
            )}
          >
            <button
              type="button"
              onClick={() => onSelectTag?.(tag)}
              className={cn(
                "text-inherit",
                onSelectTag ? "cursor-pointer" : "cursor-default",
              )}
            >
              #{tag}
            </button>
            <button
              type="button"
              onClick={() => void onRemoveTag(tag)}
              className="ml-0.5 cursor-pointer leading-none text-ink-4 hover:text-red-500"
            >
              <X size={10} />
            </button>
          </span>
        ))}
        {addingTag ? (
          <input
            autoFocus
            value={newTag}
            onChange={(event) => setNewTag(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void commitTag();
              if (event.key === "Escape") {
                setAddingTag(false);
                setNewTag("");
              }
            }}
            onBlur={() => {
              if (newTag) void commitTag();
              else setAddingTag(false);
            }}
            placeholder="tag name"
            className="h-[22px] w-[90px] rounded-md border border-accent bg-accent-tint px-2 text-[11px] outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={() => setAddingTag(true)}
            className="inline-flex h-[22px] items-center gap-1 rounded-md border border-dashed border-rule-2 px-2 text-[11px] text-ink-4 hover:border-ink-4 hover:text-ink-3"
          >
            <Plus size={10} /> tag
          </button>
        )}
      </div>
    </div>
  );
}
