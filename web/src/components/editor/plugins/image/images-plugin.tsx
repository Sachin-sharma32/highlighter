import { useCallback, useEffect, useRef } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $wrapNodeInElement, mergeRegister } from "@lexical/utils";
import {
  $createParagraphNode,
  $insertNodes,
  $isRootOrShadowRoot,
  COMMAND_PRIORITY_EDITOR,
  COMMAND_PRIORITY_HIGH,
  DRAGOVER_COMMAND,
  DROP_COMMAND,
  PASTE_COMMAND,
} from "lexical";
import { toast } from "sonner";

import { $createImageNode, ImageNode } from "./image-node";
import {
  INSERT_IMAGE_COMMAND,
  type ImagePayload,
} from "./insert-image-command";
import { dataUrlToFile, isImageFile, useImageUpload } from "./image-upload";

function extractImageFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files: File[] = [];

  if (data.items) {
    for (const item of Array.from(data.items)) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
  }

  // Fallback for browsers/sources that populate `files` without `items`.
  if (files.length === 0 && data.files) {
    for (const file of Array.from(data.files)) {
      if (isImageFile(file)) {
        files.push(file);
      }
    }
  }

  return files;
}

function extractInlineDataImages(html: string): string[] {
  if (!html || !html.includes("data:image/")) return [];
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, "text/html");
    const imgs = Array.from(doc.querySelectorAll("img"));
    return imgs
      .map((img) => img.getAttribute("src") ?? "")
      .filter((src) => src.startsWith("data:image/"));
  } catch {
    return [];
  }
}

export function ImagesPlugin() {
  const [editor] = useLexicalComposerContext();
  const uploadImage = useImageUpload();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const uploadAndInsertFiles = useCallback(
    async (files: File[]) => {
      for (const file of files) {
        const toastId = toast.loading("Uploading image…");
        try {
          const uploaded = await uploadImage(file);
          if (!mountedRef.current) {
            toast.dismiss(toastId);
            return;
          }
          editor.dispatchCommand(INSERT_IMAGE_COMMAND, uploaded);
          toast.success("Image added", { id: toastId });
        } catch (err) {
          toast.error(
            err instanceof Error ? err.message : "Couldn’t upload image.",
            { id: toastId },
          );
        }
      }
    },
    [editor, uploadImage],
  );

  useEffect(() => {
    if (!editor.hasNodes([ImageNode])) {
      throw new Error("ImagesPlugin: ImageNode is not registered on editor");
    }

    return mergeRegister(
      editor.registerCommand<ImagePayload>(
        INSERT_IMAGE_COMMAND,
        (payload) => {
          const imageNode = $createImageNode(payload);
          $insertNodes([imageNode]);
          if ($isRootOrShadowRoot(imageNode.getParentOrThrow())) {
            $wrapNodeInElement(imageNode, $createParagraphNode).selectEnd();
          }
          return true;
        },
        COMMAND_PRIORITY_EDITOR,
      ),

      editor.registerCommand(
        PASTE_COMMAND,
        (event) => {
          if (!(event instanceof ClipboardEvent)) return false;
          const imageFiles = extractImageFiles(event.clipboardData);
          if (imageFiles.length > 0) {
            event.preventDefault();
            void uploadAndInsertFiles(imageFiles);
            return true;
          }

          // Convert & upload any inline <img src="data:image/..."> even when
          // text/plain is also present so base64 never enters Convex JSON.
          const html = event.clipboardData?.getData("text/html") ?? "";
          if (html && html.includes("data:image/")) {
            const dataUrls = extractInlineDataImages(html);
            if (dataUrls.length > 0) {
              event.preventDefault();
              void (async () => {
                const files: File[] = [];
                for (let idx = 0; idx < dataUrls.length; idx++) {
                  try {
                    files.push(
                      await dataUrlToFile(
                        dataUrls[idx],
                        `pasted-image-${idx + 1}`,
                      ),
                    );
                  } catch {
                    toast.error("Couldn’t read a pasted image.");
                  }
                }
                if (files.length > 0) await uploadAndInsertFiles(files);
              })();
              return true;
            }
          }

          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),

      editor.registerCommand(
        DRAGOVER_COMMAND,
        (event) => {
          const hasImage = Array.from(event.dataTransfer?.items ?? []).some(
            (item) => item.kind === "file" && item.type.startsWith("image/"),
          );
          if (!hasImage) return false;
          event.preventDefault();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),

      editor.registerCommand(
        DROP_COMMAND,
        (event) => {
          const imageFiles = extractImageFiles(event.dataTransfer);
          if (imageFiles.length === 0) return false;
          event.preventDefault();
          void uploadAndInsertFiles(imageFiles);
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
  }, [editor, uploadAndInsertFiles]);

  return null;
}
