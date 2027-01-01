import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { friendlyErrorMessage } from "@/lib/errors";

interface NotetypeManagerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (id: Id<"flashcardNotetypes">) => void;
}

type DraftTemplate = { name: string; qfmt: string; afmt: string };

export function NotetypeManagerModal({
  open,
  onOpenChange,
  onCreated,
}: NotetypeManagerModalProps) {
  const notetypes = useQuery(api.flashcards.listNotetypes, open ? {} : "skip");
  const createNotetype = useMutation(api.flashcards.createNotetype);
  const updateNotetype = useMutation(api.flashcards.updateNotetype);
  const deleteNotetype = useMutation(api.flashcards.deleteNotetype);

  const [editingId, setEditingId] = useState<Id<"flashcardNotetypes"> | null>(
    null,
  );
  const [name, setName] = useState("");
  const [isCloze, setIsCloze] = useState(false);
  const [fields, setFields] = useState<string[]>([
    "de_word",
    "de_sentence",
    "en_word",
    "en_sentence",
    "en_note",
    "de_audio",
  ]);
  const [newField, setNewField] = useState("");
  const [templates, setTemplates] = useState<DraftTemplate[]>([
    {
      name: "DE → EN",
      qfmt: "{{de_word}}<br><small>{{de_sentence}}</small>{{de_audio}}",
      afmt: "{{FrontSide}}<hr id=answer><b>{{en_word}}</b><br>{{en_sentence}}{{#en_note}}<br><small>{{en_note}}</small>{{/en_note}}",
    },
    {
      name: "EN → DE",
      qfmt: "{{en_word}}<br><small>{{en_sentence}}</small>",
      afmt: "{{FrontSide}}<hr id=answer><b>{{de_word}}</b><br>{{de_sentence}}{{de_audio}}",
    },
  ]);
  const [saving, setSaving] = useState(false);

  function startNew() {
    setEditingId(null);
    setName("");
    setIsCloze(false);
    setFields([
      "de_word",
      "de_sentence",
      "en_word",
      "en_sentence",
      "en_note",
      "de_audio",
    ]);
    setTemplates([
      {
        name: "DE → EN",
        qfmt: "{{de_word}}<br><small>{{de_sentence}}</small>{{de_audio}}",
        afmt: "{{FrontSide}}<hr id=answer><b>{{en_word}}</b><br>{{en_sentence}}{{#en_note}}<br><small>{{en_note}}</small>{{/en_note}}",
      },
      {
        name: "EN → DE",
        qfmt: "{{en_word}}<br><small>{{en_sentence}}</small>",
        afmt: "{{FrontSide}}<hr id=answer><b>{{de_word}}</b><br>{{de_sentence}}{{de_audio}}",
      },
    ]);
  }

  function loadForEdit(nt: {
    _id: Id<"flashcardNotetypes">;
    name: string;
    isCloze: boolean;
    fields: string[];
    templates: { name: string; qfmt: string; afmt: string }[];
  }) {
    setEditingId(nt._id);
    setName(nt.name);
    setIsCloze(nt.isCloze);
    setFields([...nt.fields]);
    setTemplates(
      nt.templates.map((t) => ({ name: t.name, qfmt: t.qfmt, afmt: t.afmt })),
    );
  }

  function addField() {
    const clean = newField.trim();
    if (!clean || fields.includes(clean)) return;
    setFields((prev) => [...prev, clean]);
    setNewField("");
  }

  async function handleSave() {
    if (!name.trim() || fields.length === 0 || templates.length === 0) return;
    setSaving(true);
    try {
      if (editingId) {
        await updateNotetype({
          notetypeId: editingId,
          name: name.trim(),
          isCloze,
          fields,
          templates,
        });
        toast.success(`Updated note type "${name.trim()}"`);
      } else {
        const id = await createNotetype({
          name: name.trim(),
          isCloze,
          fields,
          templates,
        });
        toast.success(`Created note type "${name.trim()}"`);
        onCreated?.(id);
      }
      onOpenChange(false);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t save note type."));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: Id<"flashcardNotetypes">, ntName: string) {
    try {
      await deleteNotetype({ notetypeId: id });
      toast.success(`Deleted "${ntName}"`);
      if (editingId === id) startNew();
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t delete note type."));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-display">
            Manage note types & fields
          </DialogTitle>
          <DialogDescription>
            Create custom card structures like Anki (e.g.,{" "}
            <code className="font-mono text-[11px]">de_word</code>,{" "}
            <code className="font-mono text-[11px]">de_sentence</code>,{" "}
            <code className="font-mono text-[11px]">en_word</code>,{" "}
            <code className="font-mono text-[11px]">de_audio</code>) with
            multiple card templates (e.g., DE → EN and EN → DE).
          </DialogDescription>
        </DialogHeader>

        {/* Existing note types strip */}
        {notetypes && notetypes.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-[11px] uppercase tracking-wider text-ink-4">
                Your note types
              </Label>
              <button
                type="button"
                onClick={startNew}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] text-accent-2 hover:bg-paper-2"
              >
                <Plus size={11} /> New blank
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {notetypes.map((nt) => (
                <div
                  key={nt._id}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs ${
                    editingId === nt._id
                      ? "border-accent-2 bg-accent-2/10 text-ink"
                      : "border-rule bg-paper-2/60 text-ink-3"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => loadForEdit(nt)}
                    className="hover:text-ink"
                  >
                    {nt.name}{" "}
                    <span className="font-mono text-[10px] opacity-60">
                      ({nt.fields.length}f)
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(nt._id, nt.name)}
                    title={`Delete ${nt.name}`}
                    className="ml-0.5 text-ink-4 hover:text-rose-500"
                  >
                    <Trash2 size={10} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid gap-4 border-t border-rule pt-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="nt-name">Note type name</Label>
              <Input
                id="nt-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="German Vocab Custom"
              />
            </div>
            <div className="flex items-end justify-between rounded-lg border border-rule bg-paper-2/40 px-3 py-2">
              <span className="text-xs text-ink-2">Cloze mode</span>
              <Switch checked={isCloze} onCheckedChange={setIsCloze} />
            </div>
          </div>

          {/* Fields editor */}
          <div className="grid gap-2">
            <Label>Fields</Label>
            <div className="flex flex-wrap gap-1.5">
              {fields.map((f, idx) => (
                <span
                  key={`${f}-${idx}`}
                  className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper-2 px-2 py-1 font-mono text-[11px] text-ink"
                >
                  {f}
                  {fields.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setFields((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-ink-4 hover:text-rose-500"
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
            </div>
            <div className="flex gap-2">
              <Input
                value={newField}
                onChange={(e) => setNewField(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addField();
                  }
                }}
                placeholder="Add field (e.g. plural, gender, example_audio)…"
                className="h-8 text-xs"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addField}
                className="h-8 text-xs"
              >
                <Plus size={12} className="mr-1" /> Add
              </Button>
            </div>
          </div>

          {/* Card templates */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <Label>Card templates</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setTemplates((prev) => [
                    ...prev,
                    {
                      name: `Card ${prev.length + 1}`,
                      qfmt: `{{${fields[0] ?? "Front"}}}`,
                      afmt: `{{FrontSide}}<hr id=answer>{{${fields[1] ?? fields[0] ?? "Back"}}}`,
                    },
                  ])
                }
                className="h-7 gap-1 text-[11px]"
              >
                <Plus size={11} /> Add template
              </Button>
            </div>

            {templates.map((t, idx) => (
              <div
                key={idx}
                className="space-y-2 rounded-xl border border-rule bg-paper-2/30 p-3"
              >
                <div className="flex items-center gap-2">
                  <Input
                    value={t.name}
                    onChange={(e) =>
                      setTemplates((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, name: e.target.value } : item,
                        ),
                      )
                    }
                    placeholder="Template name (e.g. DE → EN)"
                    className="h-8 text-xs"
                  />
                  {templates.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setTemplates((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="h-8 w-8 p-0 text-ink-4 hover:text-rose-500"
                    >
                      <Trash2 size={13} />
                    </Button>
                  )}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="grid gap-1">
                    <span className="font-mono text-[10px] text-ink-4">
                      Front HTML
                    </span>
                    <Textarea
                      rows={2}
                      value={t.qfmt}
                      onChange={(e) =>
                        setTemplates((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, qfmt: e.target.value }
                              : item,
                          ),
                        )
                      }
                      className="font-mono text-[11px]"
                    />
                  </div>
                  <div className="grid gap-1">
                    <span className="font-mono text-[10px] text-ink-4">
                      Back HTML
                    </span>
                    <Textarea
                      rows={2}
                      value={t.afmt}
                      onChange={(e) =>
                        setTemplates((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, afmt: e.target.value }
                              : item,
                          ),
                        )
                      }
                      className="font-mono text-[11px]"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-1">
                  {fields.map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() =>
                        setTemplates((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, qfmt: `${item.qfmt}{{${f}}}` }
                              : item,
                          ),
                        )
                      }
                      className="rounded border border-rule bg-paper px-1.5 py-0.5 font-mono text-[9.5px] text-ink-4 hover:text-ink"
                      title={`Insert {{${f}}} on Front`}
                    >
                      + {`{{${f}}}`}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={saving || !name.trim() || fields.length === 0}
            onClick={() => void handleSave()}
            className="bg-ink text-paper hover:bg-ink-2"
          >
            {saving
              ? "Saving…"
              : editingId
                ? "Update note type"
                : "Create note type"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
