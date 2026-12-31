import { ImageIcon } from "lucide-react";

import { InsertImageDialog } from "@/components/editor/plugins/image/insert-image-dialog";
import { ComponentPickerOption } from "@/components/editor/plugins/picker/component-picker-option";

export function ImagePickerPlugin() {
  return new ComponentPickerOption("Image", {
    icon: <ImageIcon className="size-4" />,
    keywords: ["image", "photo", "picture", "img", "screenshot", "paste"],
    onSelect: (_, editor, showModal) =>
      showModal("Insert Image", (onClose) => (
        <InsertImageDialog editor={editor} onClose={onClose} />
      )),
  });
}
