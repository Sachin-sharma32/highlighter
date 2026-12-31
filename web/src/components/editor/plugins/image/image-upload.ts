import { useCallback } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../../../../convex/_generated/api";
import type { Id } from "../../../../../../convex/_generated/dataModel";
import { friendlyErrorMessage } from "@/lib/errors";

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

export function isImageFile(file: File): boolean {
  return file.type.startsWith("image/");
}

export function validateImageFile(file: File): string | null {
  if (!isImageFile(file)) {
    return "Only image files (PNG, JPEG, GIF, WebP, etc.) are supported.";
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return "Image is too large. Please keep images under 10 MB.";
  }
  return null;
}

export async function dataUrlToFile(
  dataUrl: string,
  filename = "pasted-image.png",
): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  const mime = blob.type || "image/png";
  const ext = mime.split("/")[1]?.split("+")[0] || "png";
  const name = filename.includes(".") ? filename : `${filename}.${ext}`;
  return new File([blob], name, { type: mime });
}

export type UploadedImage = {
  src: string;
  altText: string;
  storageId: Id<"_storage">;
};

export function useImageUpload() {
  const generateUploadUrl = useMutation(api.notes.generateImageUploadUrl);
  const getImageUrl = useMutation(api.notes.getImageUrl);

  return useCallback(
    async (file: File): Promise<UploadedImage> => {
      const validationError = validateImageFile(file);
      if (validationError) {
        throw new Error(validationError);
      }

      try {
        const postUrl = await generateUploadUrl();
        const response = await fetch(postUrl, {
          method: "POST",
          headers: { "Content-Type": file.type || "application/octet-stream" },
          body: file,
        });
        if (!response.ok) {
          throw new Error("Upload failed. Please try again.");
        }
        const { storageId } = (await response.json()) as {
          storageId: Id<"_storage">;
        };
        const url = await getImageUrl({ storageId });
        return {
          src: url,
          altText: file.name || "Pasted image",
          storageId,
        };
      } catch (err) {
        throw new Error(
          friendlyErrorMessage(
            err,
            "Couldn’t upload image. Make sure the backend is running and try again.",
          ),
          { cause: err },
        );
      }
    },
    [generateUploadUrl, getImageUrl],
  );
}
