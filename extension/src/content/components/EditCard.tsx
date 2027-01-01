import { useEffect, useRef, useState } from "react";
import { Check, Plus, Trash2, X } from "lucide-react";
import type { Collection } from "../settings";
import { CollectionSelect } from "./CollectionSelect";

interface Props {
  initialColor: string;
  initialNote: string;
  initialTags: string[];
  initialCollectionIds: string[];
  colors: { id: string; color: string }[];
  collections: Collection[];
  shadowContainer: HTMLElement;
  focus: "note" | "tag";
  onColorChange: (color: string) => void;
  onNoteCommit: (note: string) => void;
  onTagsChange: (tags: string[]) => void;
  onCollectionsChange: (ids: string[]) => void;
  onDelete: () => void;
  onClose: () => void;
}

const BUILTIN_SWATCH_MAP: Record<string, string> = {
  amber: "oklch(86% 0.13 85)",
  rose: "oklch(82% 0.11 18)",
  sage: "oklch(84% 0.1 145)",
  sky: "oklch(84% 0.09 230)",
  violet: "oklch(82% 0.1 305)",
};

export function EditCard({
  initialColor,
  initialNote,
  initialTags,
  initialCollectionIds,
  colors,
  collections,
  shadowContainer,
  focus,
  onColorChange,
  onNoteCommit,
  onTagsChange,
  onCollectionsChange,
  onDelete,
  onClose,
}: Props) {
  const [color, setColor] = useState(initialColor);
  const [note, setNote] = useState(initialNote);
  const [tags, setTags] = useState(initialTags);
  const [collectionIds, setCollectionIds] = useState(initialCollectionIds);
  const [tagDraft, setTagDraft] = useState("");
  const [savedFlash, setSavedFlash] = useState(false);

  const tagInputRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const lastCommittedNoteRef = useRef(initialNote);
  const latestNoteRef = useRef(initialNote);
  const latestTagsRef = useRef(initialTags);
  const latestTagDraftRef = useRef("");
  const onNoteCommitRef = useRef(onNoteCommit);
  const onTagsChangeRef = useRef(onTagsChange);

  useEffect(() => {
    latestNoteRef.current = note;
  }, [note]);
  useEffect(() => {
    latestTagsRef.current = tags;
  }, [tags]);
  useEffect(() => {
    latestTagDraftRef.current = tagDraft;
  }, [tagDraft]);
  useEffect(() => {
    onNoteCommitRef.current = onNoteCommit;
  }, [onNoteCommit]);
  useEffect(() => {
    onTagsChangeRef.current = onTagsChange;
  }, [onTagsChange]);

  useEffect(() => {
    if (focus === "tag") tagInputRef.current?.focus();
    else noteRef.current?.focus();
  }, [focus]);

  // Flush unsaved note or tag draft when dismissed by clicking outside on the page.
  useEffect(() => {
    return () => {
      const pendingDraft = latestTagDraftRef.current
        .trim()
        .replace(/^#/, "")
        .replace(/\s+/g, "-");
      if (pendingDraft && !latestTagsRef.current.includes(pendingDraft)) {
        onTagsChangeRef.current([...latestTagsRef.current, pendingDraft]);
      }
      if (latestNoteRef.current !== lastCommittedNoteRef.current) {
        onNoteCommitRef.current(latestNoteRef.current);
      }
    };
  }, []);

  const handleColor = (id: string) => {
    setColor(id);
    onColorChange(id);
  };

  const handleCollections = (ids: string[]) => {
    setCollectionIds(ids);
    onCollectionsChange(ids);
  };

  const removeTag = (tag: string) => {
    const next = tags.filter((t) => t !== tag);
    setTags(next);
    onTagsChange(next);
  };

  const submitTag = () => {
    const newTag = tagDraft.trim().replace(/^#/, "").replace(/\s+/g, "-");
    setTagDraft("");
    if (!newTag || tags.includes(newTag)) return;
    const next = [...tags, newTag];
    setTags(next);
    onTagsChange(next);
  };

  const commitNote = (force = false) => {
    if (!force && note === lastCommittedNoteRef.current) return;
    lastCommittedNoteRef.current = note;
    onNoteCommit(note);
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1100);
  };

  return (
    <div className="marginalia-inspector font-ui">
      {/* Compact top bar: color dots + trash + close */}
      <div className="marginalia-inspector-head">
        <div className="flex items-center gap-1.5">
          {colors.map((c) => {
            const fill = BUILTIN_SWATCH_MAP[c.id] || c.color;
            const active = c.id === color;
            return (
              <button
                key={c.id}
                type="button"
                title={c.id}
                aria-label={`Set color to ${c.id}`}
                style={{ backgroundColor: fill }}
                className={`marginalia-inspector-dot ${active ? "is-active" : ""}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleColor(c.id);
                }}
              />
            );
          })}
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            title="Delete highlight"
            aria-label="Delete highlight"
            className="marginalia-inspector-icon is-danger"
            onMouseDown={(e) => {
              e.preventDefault();
              onDelete();
            }}
          >
            <Trash2 size={13} strokeWidth={1.85} />
          </button>
          <button
            type="button"
            title="Close"
            aria-label="Close"
            className="marginalia-inspector-icon"
            onMouseDown={(e) => {
              e.preventDefault();
              commitNote();
              onClose();
            }}
          >
            <X size={14} strokeWidth={1.85} />
          </button>
        </div>
      </div>

      {/* Inline note input — clean readable prose, zero heavy borders */}
      <textarea
        ref={noteRef}
        className="marginalia-inspector-note"
        placeholder="Write a quick note…"
        rows={3}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => commitNote()}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            submitTag();
            commitNote();
            onClose();
          }
          if (e.key === "Escape") {
            e.preventDefault();
            submitTag();
            commitNote();
            onClose();
          }
        }}
      />

      {/* Compact metadata strip: collection + tags */}
      <div className="marginalia-inspector-meta">
        <div className="min-w-0">
          <CollectionSelect
            collections={collections}
            selectedIds={collectionIds}
            onChange={handleCollections}
            container={shadowContainer}
          />
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {tags.map((t) => (
            <span key={t} className="marginalia-inspector-chip">
              <span>#{t}</span>
              <button
                type="button"
                aria-label={`Remove tag ${t}`}
                className="text-ink-4 hover:text-rose-600"
                onMouseDown={(e) => {
                  e.preventDefault();
                  removeTag(t);
                }}
              >
                <X size={9} strokeWidth={2.2} />
              </button>
            </span>
          ))}
          <label className="marginalia-inspector-tag-wrap">
            <Plus size={10} className="shrink-0 text-ink-4" />
            <input
              ref={tagInputRef}
              className="marginalia-inspector-tag-input"
              placeholder="tag"
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submitTag();
                }
              }}
              onBlur={submitTag}
            />
          </label>
        </div>
      </div>

      {/* Subtle footer */}
      <div className="marginalia-inspector-foot">
        <span className="inline-flex items-center gap-1 font-mono text-[10px] text-ink-4">
          {savedFlash ? (
            <>
              <Check size={10} className="text-emerald-600" /> Saved
            </>
          ) : (
            "⌘↵ to save"
          )}
        </span>
        <button
          type="button"
          className="marginalia-inspector-done"
          onMouseDown={(e) => {
            e.preventDefault();
            submitTag();
            commitNote();
            onClose();
          }}
        >
          Done
        </button>
      </div>
    </div>
  );
}
