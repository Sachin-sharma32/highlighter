import { useEffect } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $createListItemNode, $isListItemNode } from "@lexical/list";
import { $findMatchingParent } from "@lexical/utils";
import {
  $createParagraphNode,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_HIGH,
  KEY_DOWN_COMMAND,
} from "lexical";
import { matchInsertLineShortcut } from "@/lib/editorLineShortcuts";

/**
 * VS Code / Notion style line-insertion shortcuts:
 * - `Ctrl+Enter` (`Cmd+Enter` on macOS): creates an empty line directly below the
 *   current paragraph/block/list item — even when the cursor is in the middle of a sentence.
 * - `Ctrl+Shift+Enter` (`Cmd+Shift+Enter`): creates an empty line directly above.
 */
export function InsertLineShortcutPlugin(): null {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    return editor.registerCommand<KeyboardEvent>(
      KEY_DOWN_COMMAND,
      (event) => {
        const direction = matchInsertLineShortcut(event);
        if (!direction) return false;

        let handled = false;
        editor.update(() => {
          const selection = $getSelection();
          if (!$isRangeSelection(selection)) return;

          const anchorNode = selection.anchor.getNode();
          const listItem = $findMatchingParent(anchorNode, $isListItemNode);
          if (listItem) {
            const nextItem = $createListItemNode();
            if (direction === "below") {
              listItem.insertAfter(nextItem);
            } else {
              listItem.insertBefore(nextItem);
            }
            nextItem.selectStart();
            handled = true;
            return;
          }

          const topLevel = anchorNode.getTopLevelElement();
          if (!topLevel) return;

          const nextParagraph = $createParagraphNode();
          if (direction === "below") {
            topLevel.insertAfter(nextParagraph);
          } else {
            topLevel.insertBefore(nextParagraph);
          }
          nextParagraph.selectStart();
          handled = true;
        });

        if (handled) {
          event.preventDefault();
          event.stopPropagation();
          return true;
        }
        return false;
      },
      COMMAND_PRIORITY_HIGH,
    );
  }, [editor]);

  return null;
}
