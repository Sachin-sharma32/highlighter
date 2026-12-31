import { useEffect, useRef, useState, type MouseEvent } from "react";
import {
  Check,
  Copy,
  Hash,
  MoreHorizontal,
  PenLine,
  Quote,
  StickyNote,
} from "lucide-react";

export type SelectionActionKey = "copy" | "note" | "tag" | "copySource";

interface ColorOption {
  id: string;
  color: string;
}

interface Props {
  text: string;
  colors: ColorOption[];
  defaultColor: string;
  copied: boolean;
  onSaveColor: (color: string) => void;
  onAction: (key: SelectionActionKey) => void;
}

const ACTION_ROWS: {
  label: string;
  kbd: string;
  key: SelectionActionKey;
  icon: typeof Copy;
}[] = [
  { label: "Add note", kbd: "N", key: "note", icon: StickyNote },
  { label: "Add tag", kbd: "T", key: "tag", icon: Hash },
  { label: "Copy text", kbd: "Y", key: "copy", icon: Copy },
  { label: "Copy with source", kbd: "C", key: "copySource", icon: Quote },
];

const BUILTIN_SWATCH_MAP: Record<string, string> = {
  amber: "oklch(86% 0.13 85)",
  rose: "oklch(82% 0.11 18)",
  sage: "oklch(84% 0.1 145)",
  sky: "oklch(84% 0.09 230)",
  violet: "oklch(82% 0.1 305)",
};

function swatchFill(c: ColorOption): string {
  return BUILTIN_SWATCH_MAP[c.id] || c.color;
}

function preventDefault(e: MouseEvent) {
  e.preventDefault();
}

export function SelectionToolbar({
  colors,
  defaultColor,
  copied,
  onSaveColor,
  onAction,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  const activeColor = colors.find((c) => c.id === defaultColor) ??
    colors[0] ?? { id: "amber", color: BUILTIN_SWATCH_MAP.amber };

  useEffect(() => {
    return () => {
      if (closeTimerRef.current != null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  function cancelClose() {
    if (closeTimerRef.current != null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }

  function handleMouseEnter() {
    cancelClose();
    setExpanded(true);
  }

  function handleMouseLeave() {
    if (menuOpen) return;
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      setExpanded(false);
      closeTimerRef.current = null;
    }, 240);
  }

  if (copied) {
    return (
      <div className="marginalia-nib-shell font-ui">
        <div className="marginalia-nib-pill marginalia-nib-copied">
          <Check size={13} strokeWidth={2.4} className="text-emerald-600" />
          <span>Copied</span>
        </div>
        <span className="marginalia-nib-caret" aria-hidden />
      </div>
    );
  }

  return (
    <div
      className="marginalia-nib-shell font-ui"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {/* Compact secondary actions menu (opens upward when "..." clicked) */}
      {menuOpen && (
        <div className="marginalia-nib-menu" role="menu">
          {ACTION_ROWS.map(({ key, label, kbd, icon: Icon }) => (
            <button
              key={key}
              type="button"
              role="menuitem"
              className="marginalia-nib-menu-row"
              onMouseDown={(e) => {
                preventDefault(e);
                setMenuOpen(false);
                onAction(key);
              }}
            >
              <Icon size={13} strokeWidth={1.8} className="text-ink-3" />
              <span className="flex-1 text-left">{label}</span>
              <kbd className="marginalia-nib-kbd">{kbd}</kbd>
            </button>
          ))}
        </div>
      )}

      {/* Main floating pill: collapses to a sleek pencil icon; expands smoothly to color dots on hover */}
      <div
        className={`marginalia-nib-pill ${expanded || menuOpen ? "is-expanded" : ""}`}
        data-expanded={expanded || menuOpen ? "true" : "false"}
      >
        {/* Pencil trigger — clicking directly highlights immediately in default color */}
        <button
          type="button"
          className="marginalia-nib-trigger"
          title={`Highlight (${activeColor.id}) — hover for colors`}
          aria-label="Highlight selected text"
          onMouseDown={(e) => {
            preventDefault(e);
            onSaveColor(activeColor.id);
          }}
        >
          <PenLine size={15} strokeWidth={1.9} />
          <span
            className="marginalia-nib-dot"
            style={{ backgroundColor: swatchFill(activeColor) }}
            aria-hidden
          />
        </button>

        {/* Smooth horizontal color palette reveal on hover */}
        <div
          className="marginalia-nib-drawer"
          aria-hidden={!expanded && !menuOpen}
        >
          <span className="marginalia-nib-divider" aria-hidden />
          <div className="marginalia-nib-swatches">
            {colors.map((c, idx) => (
              <button
                key={c.id}
                type="button"
                className={`marginalia-nib-swatch ${c.id === activeColor.id ? "is-default" : ""}`}
                style={{ backgroundColor: swatchFill(c) }}
                data-color={c.id}
                title={`${c.id}${idx < 5 ? ` (${idx + 1})` : ""}`}
                aria-label={`Highlight ${c.id}`}
                tabIndex={expanded || menuOpen ? 0 : -1}
                onMouseDown={(e) => {
                  preventDefault(e);
                  onSaveColor(c.id);
                }}
              />
            ))}
          </div>
          <span className="marginalia-nib-divider" aria-hidden />
          <button
            type="button"
            className={`marginalia-nib-more ${menuOpen ? "is-active" : ""}`}
            title="Note, tag, or copy"
            aria-label="More highlight options"
            tabIndex={expanded || menuOpen ? 0 : -1}
            onMouseDown={(e) => {
              preventDefault(e);
              setMenuOpen((v) => !v);
            }}
          >
            <MoreHorizontal size={14} strokeWidth={2} />
          </button>
        </div>
      </div>

      {/* Delicate downward pointer caret pointing at the highlighted line */}
      <span className="marginalia-nib-caret" aria-hidden />
    </div>
  );
}
