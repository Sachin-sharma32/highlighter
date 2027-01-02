import { useEffect, useState } from "react";
import { isDogEared, toggleDogEar } from "@/lib/easterEggs";

/**
 * Tactile bottom-right paper dog-ear fold. A subtle lifted corner is always
 * visible at rest, enlarges on hover, and snaps into a crisp folded dog-ear on
 * click — remembering folded corners locally per item.
 */
export function PaperDogEar({
  itemId,
  className = "",
}: {
  itemId: string;
  className?: string;
}) {
  const [folded, setFolded] = useState<boolean>(() => isDogEared(itemId));

  useEffect(() => {
    setFolded(isDogEared(itemId));
  }, [itemId]);

  function handleClick() {
    const next = toggleDogEar(itemId);
    setFolded(next);
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-pressed={folded}
      aria-label={folded ? "Unfold paper corner" : "Dog-ear this corner"}
      title={folded ? "Unfold dog-ear corner" : "Click to dog-ear corner"}
      data-testid="paper-dog-ear"
      data-folded={folded ? "true" : "false"}
      className={`group absolute bottom-0 right-0 z-20 h-9 w-9 cursor-pointer overflow-hidden rounded-br-xl focus-visible:outline-none ${className}`}
    >
      {/* Reveals the underlying desk/shadow beneath the peeled corner */}
      <span
        aria-hidden="true"
        className={`absolute bottom-0 right-0 block origin-bottom-right transition-all duration-300 ease-out ${
          folded
            ? "h-[30px] w-[30px]"
            : "h-[16px] w-[16px] group-hover:h-[23px] group-hover:w-[23px]"
        }`}
        style={{
          background:
            "linear-gradient(135deg, transparent 47%, color-mix(in srgb, var(--ink) 22%, transparent) 50%, var(--paper) 51%)",
        }}
      />
      {/* Folded paper flap */}
      <span
        aria-hidden="true"
        className={`absolute bottom-0 right-0 block origin-bottom-right transition-all duration-300 ease-out ${
          folded
            ? "h-[30px] w-[30px] shadow-[-2px_-2px_7px_rgba(40,24,10,0.22)]"
            : "h-[16px] w-[16px] shadow-[-1px_-1px_4px_rgba(40,24,10,0.16)] group-hover:h-[23px] group-hover:w-[23px] group-hover:shadow-[-2px_-2px_6px_rgba(40,24,10,0.2)]"
        }`}
        style={{
          background: folded
            ? "linear-gradient(135deg, var(--accent-tint) 0%, var(--paper-3) 49%, transparent 50%)"
            : "linear-gradient(135deg, var(--paper-3) 0%, var(--rule) 49%, transparent 50%)",
          borderTopLeftRadius: "3px",
          borderTop: folded
            ? "1px solid color-mix(in srgb, var(--accent-color) 55%, var(--rule-2))"
            : "1px solid var(--rule-2)",
          borderLeft: folded
            ? "1px solid color-mix(in srgb, var(--accent-color) 55%, var(--rule-2))"
            : "1px solid var(--rule-2)",
        }}
      />
    </button>
  );
}
