import { useCallback, useEffect, useRef, useState } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { useLexicalNodeSelection } from "@lexical/react/useLexicalNodeSelection";
import { mergeRegister } from "@lexical/utils";
import {
  $getNodeByKey,
  $getSelection,
  $isNodeSelection,
  CLICK_COMMAND,
  COMMAND_PRIORITY_LOW,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
  type NodeKey,
} from "lexical";
import { ImageOff, Trash2 } from "lucide-react";

import { $isImageNode } from "./image-node";

const MIN_WIDTH = 100;

export function ImageComponent({
  src,
  altText,
  width,
  nodeKey,
}: {
  src: string;
  altText: string;
  width?: number;
  nodeKey: NodeKey;
}) {
  const [editor] = useLexicalComposerContext();
  const [isSelected, setSelected, clearSelection] =
    useLexicalNodeSelection(nodeKey);
  const [draftWidth, setDraftWidth] = useState<number | null>(null);
  const [loadError, setLoadError] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const draftWidthRef = useRef<number | null>(null);

  const removeNode = useCallback(() => {
    editor.update(() => {
      const node = $getNodeByKey(nodeKey);
      if ($isImageNode(node)) {
        node.remove();
      }
    });
  }, [editor, nodeKey]);

  const onDelete = useCallback(
    (event: KeyboardEvent) => {
      if (isSelected && $isNodeSelection($getSelection())) {
        event.preventDefault();
        const node = $getNodeByKey(nodeKey);
        if ($isImageNode(node)) {
          node.remove();
          return true;
        }
      }
      return false;
    },
    [isSelected, nodeKey],
  );

  useEffect(() => {
    return mergeRegister(
      editor.registerCommand<MouseEvent>(
        CLICK_COMMAND,
        (event) => {
          const target = event.target as Node | null;
          if (target && containerRef.current?.contains(target)) {
            if (!event.shiftKey) {
              clearSelection();
            }
            setSelected(true);
            return true;
          }
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        KEY_DELETE_COMMAND,
        onDelete,
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        KEY_BACKSPACE_COMMAND,
        onDelete,
        COMMAND_PRIORITY_LOW,
      ),
    );
  }, [clearSelection, editor, onDelete, setSelected]);

  useEffect(() => {
    setLoadError(false);
  }, [src]);

  function handleResizeStart(e: React.PointerEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    const img = imgRef.current;
    if (!img) return;

    const startX = e.clientX;
    const startWidth = img.getBoundingClientRect().width;
    const maxWidth =
      containerRef.current?.parentElement?.getBoundingClientRect().width ??
      1200;

    function onPointerMove(ev: PointerEvent) {
      const delta = ev.clientX - startX;
      const next = Math.round(
        Math.min(Math.max(startWidth + delta, MIN_WIDTH), maxWidth),
      );
      draftWidthRef.current = next;
      setDraftWidth(next);
    }

    function onPointerUp() {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      const finalWidth = draftWidthRef.current;
      draftWidthRef.current = null;
      setDraftWidth(null);
      if (finalWidth !== null) {
        editor.update(() => {
          const node = $getNodeByKey(nodeKey);
          if ($isImageNode(node)) {
            node.setWidth(finalWidth);
          }
        });
      }
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  }

  const activeWidth = draftWidth ?? width;

  return (
    <span
      ref={containerRef}
      className={`group relative my-1 inline-block max-w-full align-bottom rounded-md ${
        isSelected ? "ring-2 ring-accent ring-offset-2 ring-offset-paper" : ""
      }`}
    >
      {loadError ? (
        <span className="flex items-center gap-2 rounded-md border border-dashed border-rule bg-paper-2 px-4 py-6 text-xs text-ink-4">
          <ImageOff className="size-4 shrink-0" />
          <span>{altText || "Image failed to load"}</span>
        </span>
      ) : (
        <img
          ref={imgRef}
          src={src}
          alt={altText}
          draggable={false}
          onError={() => setLoadError(true)}
          style={activeWidth ? { width: `${activeWidth}px` } : undefined}
          className="block h-auto max-w-full rounded-md border border-rule bg-paper-2"
        />
      )}

      {!loadError && (
        <>
          <button
            type="button"
            title="Remove image"
            aria-label="Remove image"
            onClick={(e) => {
              e.stopPropagation();
              removeNode();
            }}
            className={`absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-md border border-rule bg-paper/90 text-ink-3 shadow-sm transition-opacity hover:text-red-500 ${
              isSelected
                ? "opacity-100"
                : "opacity-0 group-hover:opacity-100 focus:opacity-100"
            }`}
          >
            <Trash2 className="size-3.5" />
          </button>

          <button
            type="button"
            title="Drag to resize"
            aria-label="Resize image"
            onPointerDown={handleResizeStart}
            className={`absolute bottom-2 right-2 h-3.5 w-3.5 cursor-nwse-resize rounded-sm border border-paper bg-accent shadow transition-opacity ${
              isSelected
                ? "opacity-100"
                : "opacity-0 group-hover:opacity-100 focus:opacity-100"
            }`}
          />
        </>
      )}

      {loadError && (
        <button
          type="button"
          title="Remove image"
          aria-label="Remove image"
          onClick={(e) => {
            e.stopPropagation();
            removeNode();
          }}
          className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded border border-rule bg-paper text-ink-3 hover:text-red-500"
        >
          <Trash2 className="size-3" />
        </button>
      )}
    </span>
  );
}
