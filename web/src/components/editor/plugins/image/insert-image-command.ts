import { createCommand, type LexicalCommand } from "lexical";

export interface ImagePayload {
  src: string;
  altText: string;
  width?: number;
  storageId?: string;
}

export const INSERT_IMAGE_COMMAND: LexicalCommand<ImagePayload> = createCommand(
  "INSERT_IMAGE_COMMAND",
);
