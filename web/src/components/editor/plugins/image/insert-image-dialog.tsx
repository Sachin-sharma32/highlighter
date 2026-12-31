import { useRef, useState } from "react";
import type { LexicalEditor } from "lexical";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { normalizeUrl } from "@/components/editor/plugins/link/insert-link-dialog";
import { INSERT_IMAGE_COMMAND } from "./insert-image-command";
import { useImageUpload } from "./image-upload";

export function InsertImageDialog({
  editor,
  onClose,
}: {
  editor: LexicalEditor;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"upload" | "url">("upload");
  const [url, setUrl] = useState("");
  const [altText, setAltText] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadImage = useImageUpload();

  async function handleFileSelect(file: File | undefined) {
    if (!file) return;
    setIsUploading(true);
    try {
      const uploaded = await uploadImage(file);
      editor.dispatchCommand(INSERT_IMAGE_COMMAND, {
        ...uploaded,
        altText: altText.trim() || uploaded.altText,
      });
      toast.success("Image added");
      onClose();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Couldn’t upload image.",
      );
    } finally {
      setIsUploading(false);
    }
  }

  function handleUrlConfirm() {
    if (!url.trim()) return;
    const src = normalizeUrl(url);
    editor.dispatchCommand(INSERT_IMAGE_COMMAND, {
      src,
      altText: altText.trim() || "Image",
    });
    onClose();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-1 rounded-md border border-rule bg-paper-2 p-1">
        <button
          type="button"
          onClick={() => setMode("upload")}
          className={`flex-1 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
            mode === "upload"
              ? "bg-paper text-ink shadow-sm"
              : "text-ink-3 hover:text-ink"
          }`}
        >
          Upload file
        </button>
        <button
          type="button"
          onClick={() => setMode("url")}
          className={`flex-1 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
            mode === "url"
              ? "bg-paper text-ink shadow-sm"
              : "text-ink-3 hover:text-ink"
          }`}
        >
          From URL
        </button>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="image-alt">Alt text (optional)</Label>
        <Input
          id="image-alt"
          value={altText}
          onChange={(e) => setAltText(e.target.value)}
          placeholder="Describe the image"
          disabled={isUploading}
        />
      </div>

      {mode === "upload" ? (
        <div className="flex flex-col gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void handleFileSelect(e.target.files?.[0])}
          />
          <button
            type="button"
            disabled={isUploading}
            onClick={() => fileInputRef.current?.click()}
            className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-rule bg-paper-2 px-4 py-8 text-xs text-ink-3 transition-colors hover:border-ink-4 hover:text-ink disabled:opacity-60"
          >
            {isUploading ? (
              <>
                <Loader2 className="size-5 animate-spin" />
                <span>Uploading image…</span>
              </>
            ) : (
              <>
                <Upload className="size-5" />
                <span>Click to choose an image (max 10 MB)</span>
                <span className="text-[11px] text-ink-4">
                  Tip: you can also press Ctrl+V or drag &amp; drop directly
                  into the note
                </span>
              </>
            )}
          </button>
          <div className="flex justify-end">
            <Button variant="ghost" onClick={onClose} disabled={isUploading}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <Label htmlFor="image-url">Image URL</Label>
            <Input
              id="image-url"
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleUrlConfirm();
                }
              }}
              placeholder="https://example.com/image.png"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={handleUrlConfirm} disabled={!url.trim()}>
              Insert
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
