import { useEffect, useState } from "react";
import { useMutation } from "convex/react";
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
import { Switch } from "@/components/ui/switch";
import { friendlyErrorMessage } from "@/lib/errors";

export interface DeckOptionsTarget {
  _id: Id<"flashcardDecks">;
  name: string;
  description?: string;
  desiredRetention: number;
  learningSteps: string[];
  relearningSteps: string[];
  newPerDay: number;
  reviewsPerDay: number;
  maximumInterval: number;
  enableFuzz: boolean;
  buryNewSiblings: boolean;
  buryReviewSiblings: boolean;
  rolloverHour: number;
  maxAnswerSeconds?: number;
  autoFailOnTimeout?: boolean;
  fsrsWeights?: number[];
}

interface DeckOptionsModalProps {
  deck: DeckOptionsTarget | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function DeckOptionsModal({
  deck,
  open,
  onOpenChange,
}: DeckOptionsModalProps) {
  const updateDeckOptions = useMutation(api.flashcards.updateDeckOptions);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [retention, setRetention] = useState("0.9");
  const [learningSteps, setLearningSteps] = useState("1m 10m");
  const [relearningSteps, setRelearningSteps] = useState("10m");
  const [newPerDay, setNewPerDay] = useState("20");
  const [reviewsPerDay, setReviewsPerDay] = useState("200");
  const [maximumInterval, setMaximumInterval] = useState("36500");
  const [rolloverHour, setRolloverHour] = useState("4");
  const [maxAnswerSeconds, setMaxAnswerSeconds] = useState("60");
  const [autoFailOnTimeout, setAutoFailOnTimeout] = useState(false);
  const [enableFuzz, setEnableFuzz] = useState(true);
  const [buryNewSiblings, setBuryNewSiblings] = useState(true);
  const [buryReviewSiblings, setBuryReviewSiblings] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!deck || !open) return;
    setName(deck.name);
    setDescription(deck.description ?? "");
    setRetention(String(deck.desiredRetention));
    setLearningSteps(deck.learningSteps.join(" "));
    setRelearningSteps(deck.relearningSteps.join(" "));
    setNewPerDay(String(deck.newPerDay));
    setReviewsPerDay(String(deck.reviewsPerDay));
    setMaximumInterval(String(deck.maximumInterval));
    setRolloverHour(String(deck.rolloverHour));
    setMaxAnswerSeconds(String(deck.maxAnswerSeconds ?? 60));
    setAutoFailOnTimeout(deck.autoFailOnTimeout ?? false);
    setEnableFuzz(deck.enableFuzz);
    setBuryNewSiblings(deck.buryNewSiblings);
    setBuryReviewSiblings(deck.buryReviewSiblings);
  }, [deck, open]);

  async function handleSave() {
    if (!deck) return;
    setSaving(true);
    try {
      await updateDeckOptions({
        deckId: deck._id,
        name: name.trim(),
        description,
        desiredRetention: Number(retention),
        learningSteps: learningSteps.split(/[\s,]+/).filter(Boolean),
        relearningSteps: relearningSteps.split(/[\s,]+/).filter(Boolean),
        newPerDay: Number(newPerDay),
        reviewsPerDay: Number(reviewsPerDay),
        maximumInterval: Number(maximumInterval),
        rolloverHour: Number(rolloverHour),
        maxAnswerSeconds: Number(maxAnswerSeconds),
        autoFailOnTimeout,
        enableFuzz,
        buryNewSiblings,
        buryReviewSiblings,
      });
      toast.success("Deck options saved");
      onOpenChange(false);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t update deck options."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display">
            Deck options (FSRS-6)
          </DialogTitle>
          <DialogDescription>
            Configure Anki-compatible learning steps, daily limits, sibling
            burying, and FSRS-6 target retention.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-2">
          <div className="grid gap-1.5">
            <Label htmlFor="deck-name">Deck name (use :: for subdecks)</Label>
            <Input
              id="deck-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="deck-desc">Description (optional)</Label>
            <Input
              id="deck-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What you're studying…"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="deck-new">New cards / day</Label>
              <Input
                id="deck-new"
                type="number"
                min={0}
                max={9999}
                value={newPerDay}
                onChange={(e) => setNewPerDay(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="deck-rev">Max reviews / day</Label>
              <Input
                id="deck-rev"
                type="number"
                min={0}
                max={9999}
                value={reviewsPerDay}
                onChange={(e) => setReviewsPerDay(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label
                htmlFor="deck-lsteps"
                title="Leave empty to let FSRS-6 schedule short-term intervals directly."
              >
                Learning steps
              </Label>
              <Input
                id="deck-lsteps"
                value={learningSteps}
                onChange={(e) => setLearningSteps(e.target.value)}
                placeholder="1m 10m (or blank for FSRS)"
              />
            </div>
            <div className="grid gap-1.5">
              <Label
                htmlFor="deck-rsteps"
                title="Leave empty to let FSRS-6 schedule relearning intervals directly."
              >
                Relearning steps
              </Label>
              <Input
                id="deck-rsteps"
                value={relearningSteps}
                onChange={(e) => setRelearningSteps(e.target.value)}
                placeholder="10m (or blank for FSRS)"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="grid gap-1.5">
              <Label htmlFor="deck-ret">Retention</Label>
              <Input
                id="deck-ret"
                type="number"
                step="0.01"
                min={0.7}
                max={0.99}
                value={retention}
                onChange={(e) => setRetention(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="deck-maxivl">Max ivl (d)</Label>
              <Input
                id="deck-maxivl"
                type="number"
                min={1}
                max={36500}
                value={maximumInterval}
                onChange={(e) => setMaximumInterval(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="deck-roll">Day starts (hr)</Label>
              <Input
                id="deck-roll"
                type="number"
                min={0}
                max={23}
                value={rolloverHour}
                onChange={(e) => setRolloverHour(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label
                htmlFor="deck-timer"
                title="Caps the displayed elapsed timer per card (0 hides the timer). Does not automatically mark cards Again."
              >
                Timer cap (s)
              </Label>
              <Input
                id="deck-timer"
                type="number"
                min={0}
                max={600}
                value={maxAnswerSeconds}
                onChange={(e) => setMaxAnswerSeconds(e.target.value)}
              />
            </div>
          </div>

          {deck?.fsrsWeights && deck.fsrsWeights.length === 21 && (
            <p className="rounded-lg border border-rule bg-paper-2/60 px-3 py-2 font-mono text-[10.5px] text-ink-3">
              Using imported 21-parameter custom FSRS-6 weights from Anki.
            </p>
          )}

          <div className="space-y-3 rounded-xl border border-rule bg-paper-2/40 p-3.5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-ink">
                  Auto-mark Again on timeout
                </p>
                <p className="text-[11px] text-ink-4">
                  Automatically grades Again & advances when the card timer
                  reaches the cap above.
                </p>
              </div>
              <Switch
                checked={autoFailOnTimeout}
                onCheckedChange={setAutoFailOnTimeout}
              />
            </div>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-ink">
                  Enable fuzz factor
                </p>
                <p className="text-[11px] text-ink-4">
                  Slightly spreads due dates so reviews don’t bunch up.
                </p>
              </div>
              <Switch checked={enableFuzz} onCheckedChange={setEnableFuzz} />
            </div>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-ink">
                  Bury new siblings
                </p>
                <p className="text-[11px] text-ink-4">
                  Hides related cards from the same note until tomorrow.
                </p>
              </div>
              <Switch
                checked={buryNewSiblings}
                onCheckedChange={setBuryNewSiblings}
              />
            </div>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-ink">
                  Bury review siblings
                </p>
                <p className="text-[11px] text-ink-4">
                  Prevents reversed/cloze siblings from spoiling recall.
                </p>
              </div>
              <Switch
                checked={buryReviewSiblings}
                onCheckedChange={setBuryReviewSiblings}
              />
            </div>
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
            disabled={saving || !name.trim()}
            onClick={() => void handleSave()}
            className="bg-ink text-paper hover:bg-ink-2"
          >
            {saving ? "Saving…" : "Save options"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
