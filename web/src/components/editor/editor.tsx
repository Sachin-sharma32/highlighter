import { useEffect, useMemo, useRef, useState } from "react";

import { CodeHighlightNode, CodeNode } from "@lexical/code";
import {
  ClearEditorExtension,
  TabIndentationExtension,
} from "@lexical/extension";
import { HistoryExtension } from "@lexical/history";
import { ClickableLinkExtension, LinkExtension } from "@lexical/link";
import { CheckListExtension, ListExtension } from "@lexical/list";
import { LexicalExtensionComposer } from "@lexical/react/LexicalExtensionComposer";
import { HorizontalRuleNode } from "@lexical/react/LexicalHorizontalRuleNode";
import { MarkdownShortcutPlugin } from "@lexical/react/LexicalMarkdownShortcutPlugin";
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin";
import { TablePlugin } from "@lexical/react/LexicalTablePlugin";
import { RichTextExtension } from "@lexical/rich-text";
import { TableCellNode, TableNode, TableRowNode } from "@lexical/table";
import {
  BOLD_ITALIC_STAR,
  BOLD_STAR,
  CHECK_LIST,
  CODE,
  HEADING,
  INLINE_CODE,
  ITALIC_STAR,
  ORDERED_LIST,
  QUOTE,
  STRIKETHROUGH,
  UNORDERED_LIST,
} from "@lexical/markdown";
import { $setBlocksType } from "@lexical/selection";
import { $createCodeNode } from "@lexical/code";
import {
  $createParagraphNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  CAN_REDO_COMMAND,
  CAN_UNDO_COMMAND,
  COMMAND_PRIORITY_LOW,
  FORMAT_TEXT_COMMAND,
  REDO_COMMAND,
  UNDO_COMMAND,
  type EditorState,
  type SerializedEditorState,
  configExtension,
  defineExtension,
} from "lexical";
import {
  $createHeadingNode,
  $createQuoteNode,
  type HeadingTagType,
} from "@lexical/rich-text";
import {
  INSERT_CHECK_LIST_COMMAND,
  INSERT_ORDERED_LIST_COMMAND,
  INSERT_UNORDERED_LIST_COMMAND,
} from "@lexical/list";
import {
  Bold as BoldIcon,
  ChevronDown as ChevronDownIcon,
  Code as CodeIcon,
  Heading1 as Heading1Icon,
  Heading2 as Heading2Icon,
  Heading3 as Heading3Icon,
  Image as ImageIcon,
  Italic as ItalicIcon,
  Link as LinkIcon,
  List as ListIcon,
  ListCollapse as ListCollapseIcon,
  ListOrdered as ListOrderedIcon,
  ListTodo as ListTodoIcon,
  Quote as QuoteIcon,
  Redo2 as RedoIcon,
  Type as TypeIcon,
  Underline as UnderlineIcon,
  Undo2 as UndoIcon,
} from "lucide-react";
import { useIsMobile } from "@/hooks/useIsMobile";

import { ContentEditable } from "@/components/editor/editor-ui/content-editable";
import { InsertLinkDialog } from "@/components/editor/plugins/link/insert-link-dialog";
import { FloatingLinkEditorPlugin } from "@/components/editor/plugins/link/floating-link-editor-plugin";
import { ImageNode } from "@/components/editor/plugins/image/image-node";
import { ImagesPlugin } from "@/components/editor/plugins/image/images-plugin";
import { InsertImageDialog } from "@/components/editor/plugins/image/insert-image-dialog";
import { CodeHighlightPlugin } from "@/components/editor/plugins/code-highlight-plugin";
import { ComponentPickerMenuPlugin } from "@/components/editor/plugins/component-picker-menu-plugin";
import { ListCommandsPlugin } from "@/components/editor/plugins/list-commands-plugin";
import { InsertLineShortcutPlugin } from "@/components/editor/plugins/insert-line-shortcut-plugin";
import { CollapsiblePlugin } from "@/components/editor/plugins/collapsible/collapsible-plugin";
import { INSERT_COLLAPSIBLE_COMMAND } from "@/components/editor/plugins/collapsible/insert-collapsible-command";
import { CollapsibleContainerNode } from "@/components/editor/plugins/collapsible/collapsible-container-node";
import { CollapsibleContentNode } from "@/components/editor/plugins/collapsible/collapsible-content-node";
import { CollapsibleTitleNode } from "@/components/editor/plugins/collapsible/collapsible-title-node";
import { BulletedListPickerPlugin } from "@/components/editor/plugins/picker/bulleted-list-picker-plugin";
import { CheckListPickerPlugin } from "@/components/editor/plugins/picker/check-list-picker-plugin";
import { CodePickerPlugin } from "@/components/editor/plugins/picker/code-picker-plugin";
import { HeadingPickerPlugin } from "@/components/editor/plugins/picker/heading-picker-plugin";
import { ImagePickerPlugin } from "@/components/editor/plugins/picker/image-picker-plugin";
import { CollapsiblePickerPlugin } from "@/components/editor/plugins/picker/collapsible-picker-plugin";
import { NumberedListPickerPlugin } from "@/components/editor/plugins/picker/numbered-list-picker-plugin";
import { LinkPickerPlugin } from "@/components/editor/plugins/picker/link-picker-plugin";
import { ParagraphPickerPlugin } from "@/components/editor/plugins/picker/paragraph-picker-plugin";
import { QuotePickerPlugin } from "@/components/editor/plugins/picker/quote-picker-plugin";
import { ToolbarPlugin } from "@/components/editor/plugins/toolbar/toolbar-plugin";
import { useToolbarContext } from "@/components/editor/context/toolbar-context";
import { editorTheme } from "@/components/editor/themes/editor-theme";
import { TooltipProvider } from "@/components/ui/tooltip";

import "@/components/editor/themes/editor-theme.css";

const placeholder = "Type / for commands…";

function ToolbarButton({
  active,
  title,
  onClick,
  mobile = false,
  disabled = false,
  testId,
  children,
}: {
  active: boolean;
  title: string;
  onClick: () => void;
  mobile?: boolean;
  disabled?: boolean;
  testId?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      data-testid={testId}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={
        mobile
          ? `ios-chrome flex h-9 min-w-[38px] shrink-0 items-center justify-center rounded-lg transition-colors active:scale-95 disabled:pointer-events-none disabled:opacity-35 ${
              active
                ? "bg-accent-tint text-accent-2"
                : "text-ink-2 active:bg-paper-2"
            }`
          : `flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-paper-2 disabled:pointer-events-none disabled:opacity-35 ${
              active ? "bg-paper-2 text-ink" : "text-ink-3"
            }`
      }
    >
      {children}
    </button>
  );
}

function ToolbarButtons({ mobile = false }: { mobile?: boolean }) {
  const { activeEditor, blockType, isBold, isItalic, isUnderline, showModal } =
    useToolbarContext();
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  useEffect(() => {
    const unregUndo = activeEditor.registerCommand(
      CAN_UNDO_COMMAND,
      (payload) => {
        setCanUndo(payload);
        return false;
      },
      COMMAND_PRIORITY_LOW,
    );
    const unregRedo = activeEditor.registerCommand(
      CAN_REDO_COMMAND,
      (payload) => {
        setCanRedo(payload);
        return false;
      },
      COMMAND_PRIORITY_LOW,
    );
    return () => {
      unregUndo();
      unregRedo();
    };
  }, [activeEditor]);

  function handleUndo() {
    activeEditor.focus();
    activeEditor.dispatchCommand(UNDO_COMMAND, undefined);
  }

  function handleRedo() {
    activeEditor.focus();
    activeEditor.dispatchCommand(REDO_COMMAND, undefined);
  }

  function toggleFormat(format: "bold" | "italic" | "underline") {
    activeEditor.focus();
    activeEditor.dispatchCommand(FORMAT_TEXT_COMMAND, format);
  }

  function setHeading(level: HeadingTagType) {
    if (blockType === level) {
      setParagraph();
      return;
    }
    activeEditor.focus();
    activeEditor.update(() => {
      const selection = $getSelection();
      const root = $getRoot();
      const anchorKey = $isRangeSelection(selection)
        ? selection.anchor.key
        : null;
      const noUsableSelection =
        !$isRangeSelection(selection) || anchorKey === root.getKey();
      if (noUsableSelection) {
        const heading = $createHeadingNode(level);
        const first = root.getFirstChild();
        if (first && $isElementNode(first) && first.isEmpty()) {
          first.replace(heading);
        } else {
          root.append(heading);
        }
        heading.select();
        return;
      }
      $setBlocksType(selection, () => $createHeadingNode(level));
    });
  }

  function setParagraph() {
    activeEditor.focus();
    activeEditor.update(() => {
      const selection = $getSelection();
      if ($isRangeSelection(selection)) {
        $setBlocksType(selection, () => $createParagraphNode());
      }
    });
  }

  function setQuote() {
    if (blockType === "quote") {
      setParagraph();
      return;
    }
    activeEditor.focus();
    activeEditor.update(() => {
      const selection = $getSelection();
      if ($isRangeSelection(selection)) {
        $setBlocksType(selection, () => $createQuoteNode());
      }
    });
  }

  function setCode() {
    if (blockType === "code") {
      setParagraph();
      return;
    }
    activeEditor.focus();
    activeEditor.update(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return;
      if (selection.isCollapsed()) {
        $setBlocksType(selection, () => $createCodeNode());
      } else {
        const text = selection.getTextContent();
        const node = $createCodeNode();
        selection.insertNodes([node]);
        const next = $getSelection();
        if ($isRangeSelection(next)) next.insertRawText(text);
      }
    });
  }

  function insertLink() {
    let initialText = "";
    activeEditor.getEditorState().read(() => {
      const selection = $getSelection();
      if ($isRangeSelection(selection)) {
        initialText = selection.getTextContent();
      }
    });
    showModal("Insert Link", (onClose) => (
      <InsertLinkDialog
        editor={activeEditor}
        onClose={onClose}
        initialText={initialText}
      />
    ));
  }

  function insertImage() {
    showModal("Insert Image", (onClose) => (
      <InsertImageDialog editor={activeEditor} onClose={onClose} />
    ));
  }

  function toggleList(type: "bullet" | "number" | "check") {
    if (blockType === type) {
      setParagraph();
      return;
    }
    if (type === "bullet") {
      activeEditor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined);
    } else if (type === "number") {
      activeEditor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined);
    } else {
      activeEditor.dispatchCommand(INSERT_CHECK_LIST_COMMAND, undefined);
    }
  }

  function insertToggle() {
    activeEditor.focus();
    activeEditor.dispatchCommand(INSERT_COLLAPSIBLE_COMMAND, undefined);
  }

  if (mobile) {
    return (
      <div
        data-testid="mobile-editor-toolbar"
        style={{ marginBottom: "var(--keyboard-inset, 0px)" }}
        className="ios-glass ios-hairline-t pb-safe flex shrink-0 items-center gap-1 px-2 pt-1.5 transition-[margin-bottom] duration-150"
      >
        <div className="mb-1.5 flex shrink-0 items-center gap-0.5 pr-1">
          <ToolbarButton
            mobile
            active={false}
            disabled={!canUndo}
            title="Undo"
            testId="mobile-editor-undo"
            onClick={handleUndo}
          >
            <UndoIcon className="size-[17px]" />
          </ToolbarButton>
          <ToolbarButton
            mobile
            active={false}
            disabled={!canRedo}
            title="Redo"
            testId="mobile-editor-redo"
            onClick={handleRedo}
          >
            <RedoIcon className="size-[17px]" />
          </ToolbarButton>
          <span className="ml-1 h-5 w-px shrink-0 bg-rule" />
        </div>
        <div className="noscroll flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto pb-1.5">
          <ToolbarButton
            mobile
            active={isBold}
            title="Bold"
            onClick={() => toggleFormat("bold")}
          >
            <BoldIcon className="size-[17px]" />
          </ToolbarButton>
          <ToolbarButton
            mobile
            active={isItalic}
            title="Italic"
            onClick={() => toggleFormat("italic")}
          >
            <ItalicIcon className="size-[17px]" />
          </ToolbarButton>
          <ToolbarButton
            mobile
            active={isUnderline}
            title="Underline"
            onClick={() => toggleFormat("underline")}
          >
            <UnderlineIcon className="size-[17px]" />
          </ToolbarButton>
          <span className="mx-1 h-5 w-px shrink-0 bg-rule" />
          <ToolbarButton
            mobile
            active={blockType === "h1"}
            title="Heading 1"
            onClick={() => setHeading("h1")}
          >
            <Heading1Icon className="size-[17px]" />
          </ToolbarButton>
          <ToolbarButton
            mobile
            active={blockType === "h2"}
            title="Heading 2"
            onClick={() => setHeading("h2")}
          >
            <Heading2Icon className="size-[17px]" />
          </ToolbarButton>
          <ToolbarButton
            mobile
            active={blockType === "h3"}
            title="Heading 3"
            onClick={() => setHeading("h3")}
          >
            <Heading3Icon className="size-[17px]" />
          </ToolbarButton>
          <ToolbarButton
            mobile
            active={blockType === "paragraph"}
            title="Paragraph"
            onClick={setParagraph}
          >
            <TypeIcon className="size-[17px]" />
          </ToolbarButton>
          <span className="mx-1 h-5 w-px shrink-0 bg-rule" />
          <ToolbarButton
            mobile
            active={blockType === "bullet"}
            title="Bulleted list"
            onClick={() => toggleList("bullet")}
          >
            <ListIcon className="size-[17px]" />
          </ToolbarButton>
          <ToolbarButton
            mobile
            active={blockType === "number"}
            title="Numbered list"
            onClick={() => toggleList("number")}
          >
            <ListOrderedIcon className="size-[17px]" />
          </ToolbarButton>
          <ToolbarButton
            mobile
            active={blockType === "check"}
            title="Check list"
            onClick={() => toggleList("check")}
          >
            <ListTodoIcon className="size-[17px]" />
          </ToolbarButton>
          <ToolbarButton
            mobile
            active={false}
            title="Toggle list"
            onClick={insertToggle}
          >
            <ListCollapseIcon className="size-[17px]" />
          </ToolbarButton>
          <span className="mx-1 h-5 w-px shrink-0 bg-rule" />
          <ToolbarButton
            mobile
            active={blockType === "quote"}
            title="Quote"
            onClick={setQuote}
          >
            <QuoteIcon className="size-[17px]" />
          </ToolbarButton>
          <ToolbarButton
            mobile
            active={blockType === "code"}
            title="Code block"
            onClick={setCode}
          >
            <CodeIcon className="size-[17px]" />
          </ToolbarButton>
          <span className="mx-1 h-5 w-px shrink-0 bg-rule" />
          <ToolbarButton
            mobile
            active={false}
            title="Link"
            onClick={insertLink}
          >
            <LinkIcon className="size-[17px]" />
          </ToolbarButton>
          <ToolbarButton
            mobile
            active={false}
            title="Insert image"
            onClick={insertImage}
          >
            <ImageIcon className="size-[17px]" />
          </ToolbarButton>
        </div>
        <button
          type="button"
          aria-label="Dismiss keyboard"
          onClick={() => {
            if (document.activeElement instanceof HTMLElement) {
              document.activeElement.blur();
            }
          }}
          className="ios-chrome mb-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rule/80 bg-paper text-ink-3 active:bg-paper-2"
        >
          <ChevronDownIcon className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-0.5 border-b border-rule px-3 py-1.5">
      <ToolbarButton
        active={isBold}
        title="Bold (Ctrl+B)"
        onClick={() => toggleFormat("bold")}
      >
        <BoldIcon className="size-4" />
      </ToolbarButton>
      <ToolbarButton
        active={isItalic}
        title="Italic (Ctrl+I)"
        onClick={() => toggleFormat("italic")}
      >
        <ItalicIcon className="size-4" />
      </ToolbarButton>
      <ToolbarButton
        active={isUnderline}
        title="Underline (Ctrl+U)"
        onClick={() => toggleFormat("underline")}
      >
        <UnderlineIcon className="size-4" />
      </ToolbarButton>
      <span className="mx-1 h-5 w-px bg-rule" />
      <ToolbarButton
        active={blockType === "paragraph"}
        title="Paragraph"
        onClick={setParagraph}
      >
        <TypeIcon className="size-4" />
      </ToolbarButton>
      <ToolbarButton
        active={blockType === "h1"}
        title="Heading 1"
        onClick={() => setHeading("h1")}
      >
        <Heading1Icon className="size-4" />
      </ToolbarButton>
      <ToolbarButton
        active={blockType === "h2"}
        title="Heading 2"
        onClick={() => setHeading("h2")}
      >
        <Heading2Icon className="size-4" />
      </ToolbarButton>
      <ToolbarButton
        active={blockType === "h3"}
        title="Heading 3"
        onClick={() => setHeading("h3")}
      >
        <Heading3Icon className="size-4" />
      </ToolbarButton>
      <span className="mx-1 h-5 w-px bg-rule" />
      <ToolbarButton
        active={blockType === "bullet"}
        title="Bulleted list"
        onClick={() => toggleList("bullet")}
      >
        <ListIcon className="size-4" />
      </ToolbarButton>
      <ToolbarButton
        active={blockType === "number"}
        title="Numbered list"
        onClick={() => toggleList("number")}
      >
        <ListOrderedIcon className="size-4" />
      </ToolbarButton>
      <ToolbarButton
        active={blockType === "check"}
        title="Check list"
        onClick={() => toggleList("check")}
      >
        <ListTodoIcon className="size-4" />
      </ToolbarButton>
      <ToolbarButton active={false} title="Toggle list" onClick={insertToggle}>
        <ListCollapseIcon className="size-4" />
      </ToolbarButton>
      <span className="mx-1 h-5 w-px bg-rule" />
      <ToolbarButton
        active={blockType === "quote"}
        title="Quote"
        onClick={setQuote}
      >
        <QuoteIcon className="size-4" />
      </ToolbarButton>
      <ToolbarButton
        active={blockType === "code"}
        title="Code block"
        onClick={setCode}
      >
        <CodeIcon className="size-4" />
      </ToolbarButton>
      <span className="mx-1 h-5 w-px bg-rule" />
      <ToolbarButton active={false} title="Link" onClick={insertLink}>
        <LinkIcon className="size-4" />
      </ToolbarButton>
      <ToolbarButton
        active={false}
        title="Insert image (or paste with Ctrl+V)"
        onClick={insertImage}
      >
        <ImageIcon className="size-4" />
      </ToolbarButton>
    </div>
  );
}

export function Editor({
  editorState,
  editorSerializedState,
  onChange,
  onSerializedChange,
  mobileHeader,
}: {
  editorState?: EditorState;
  editorSerializedState?: SerializedEditorState;
  onChange?: (editorState: EditorState) => void;
  onSerializedChange?: (editorSerializedState: SerializedEditorState) => void;
  mobileHeader?: React.ReactNode;
}) {
  const isMobile = useIsMobile();
  // Capture the initial state ONCE per mount. The parent should remount via
  // `key` when switching notes — within a single note's editing session we
  // must ignore subsequent prop changes (otherwise live edits get wiped).
  const [initialState] = useState(() => ({
    serialized: editorSerializedState,
    state: editorState,
  }));
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  // Always open a note at the top rather than scrolled to the bottom.
  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, []);

  const AppExtension = useMemo(
    () =>
      defineExtension({
        dependencies: [
          RichTextExtension,
          configExtension(ListExtension, { shouldPreserveNumbering: false }),
          CheckListExtension,
          LinkExtension,
          configExtension(ClickableLinkExtension, { newTab: true }),
          ClearEditorExtension,
          HistoryExtension,
          TabIndentationExtension,
        ],
        name: "@shadcn-editor",
        namespace: "NoteEditor",
        nodes: [
          CodeNode,
          CodeHighlightNode,
          CollapsibleContainerNode,
          CollapsibleTitleNode,
          CollapsibleContentNode,
          HorizontalRuleNode,
          ImageNode,
          TableNode,
          TableRowNode,
          TableCellNode,
        ],
        onError(error: Error) {
          console.error("Lexical editor error:", error);
        },
        $initialEditorState(editor) {
          if (initialState.serialized) {
            try {
              const parsed = editor.parseEditorState(initialState.serialized);
              editor.setEditorState(parsed);
            } catch (err) {
              console.error("Failed to parse note state:", err);
            }
          } else if (initialState.state) {
            editor.setEditorState(initialState.state);
          }
        },
        theme: editorTheme,
      }),
    [initialState],
  );

  return (
    <div className="flex h-full w-full min-w-0 flex-col bg-paper">
      <LexicalExtensionComposer extension={AppExtension} contentEditable={null}>
        <TooltipProvider>
          {!isMobile && (
            <ToolbarPlugin>{() => <ToolbarButtons />}</ToolbarPlugin>
          )}
          <div
            ref={scrollContainerRef}
            className={
              isMobile
                ? "ios-scroll relative min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto"
                : "relative min-w-0 flex-1 overflow-x-auto overflow-y-auto"
            }
          >
            {isMobile && mobileHeader}
            <div className="relative min-w-0">
              <ContentEditable
                placeholder={placeholder}
                placeholderClassName={
                  isMobile
                    ? "px-5 py-3 text-[16px] text-ink-4"
                    : "px-6 py-5 text-ink-4"
                }
                className={
                  isMobile
                    ? "min-h-[60dvh] w-full break-words px-5 pb-[45vh] pt-2 text-[16.5px] leading-[1.68] outline-none"
                    : "min-h-full w-full break-words px-6 pt-5 pb-[50vh] outline-none"
                }
              />
            </div>
            <CodeHighlightPlugin />
            <FloatingLinkEditorPlugin />
            <ImagesPlugin />
            <TablePlugin hasCellMerge={false} hasCellBackgroundColor={false} />
            <ListCommandsPlugin />
            <InsertLineShortcutPlugin />
            <CollapsiblePlugin />
            <MarkdownShortcutPlugin
              transformers={[
                HEADING,
                QUOTE,
                CODE,
                UNORDERED_LIST,
                ORDERED_LIST,
                CHECK_LIST,
                BOLD_ITALIC_STAR,
                BOLD_STAR,
                ITALIC_STAR,
                INLINE_CODE,
                STRIKETHROUGH,
              ]}
            />
            <ComponentPickerMenuPlugin
              baseOptions={[
                ParagraphPickerPlugin(),
                HeadingPickerPlugin({ n: 1 }),
                HeadingPickerPlugin({ n: 2 }),
                HeadingPickerPlugin({ n: 3 }),
                NumberedListPickerPlugin(),
                BulletedListPickerPlugin(),
                CheckListPickerPlugin(),
                CollapsiblePickerPlugin(),
                QuotePickerPlugin(),
                CodePickerPlugin(),
                LinkPickerPlugin(),
                ImagePickerPlugin(),
              ]}
            />
          </div>
          {isMobile && (
            <ToolbarPlugin>{() => <ToolbarButtons mobile />}</ToolbarPlugin>
          )}
          <OnChangePlugin
            ignoreSelectionChange={true}
            onChange={(state) => {
              onChange?.(state);
              onSerializedChange?.(state.toJSON());
            }}
          />
        </TooltipProvider>
      </LexicalExtensionComposer>
    </div>
  );
}
