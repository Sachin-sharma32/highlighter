import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

export interface PaneLayoutValue {
  /** Live pixel width of the enclosing working pane (0 before first measure). */
  paneWidth: number;
  /** True when this pane is narrower than 680px (master-detail collapses to 1 col). */
  isNarrowPane: boolean;
  /** True when this pane is very compact (< 500px). */
  isCompactPane: boolean;
  /** True when rendered inside the split-screen Side Panel. */
  inSidePanel: boolean;
  /** True when master-detail views should collapse the secondary list sidebar (e.g. split screen open or narrow pane). */
  collapseListColumn: boolean;
}

export function shouldCollapseListColumn(
  singleColumn: boolean,
  paneWidth: number,
): boolean {
  return singleColumn || (paneWidth > 0 && paneWidth < 680);
}

const PaneLayoutContext = createContext<PaneLayoutValue>({
  paneWidth: 1200,
  isNarrowPane: false,
  isCompactPane: false,
  inSidePanel: false,
  collapseListColumn: false,
});

export function PaneWidthProvider({
  inSidePanel = false,
  singleColumn = false,
  className = "relative flex min-h-0 min-w-0 flex-1 overflow-hidden",
  style,
  children,
}: {
  inSidePanel?: boolean;
  singleColumn?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [paneWidth, setPaneWidth] = useState<number>(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const measure = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) {
        setPaneWidth((prev) => (Math.abs(prev - next) >= 4 ? next : prev));
      }
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const value = useMemo<PaneLayoutValue>(() => {
    const isNarrowPane = paneWidth > 0 && paneWidth < 680;
    return {
      paneWidth,
      isNarrowPane,
      isCompactPane: paneWidth > 0 && paneWidth < 500,
      inSidePanel,
      collapseListColumn: shouldCollapseListColumn(singleColumn, paneWidth),
    };
  }, [inSidePanel, paneWidth, singleColumn]);

  return (
    <PaneLayoutContext.Provider value={value}>
      <div
        ref={ref}
        style={style}
        className={className}
        data-pane-narrow={value.isNarrowPane ? "true" : undefined}
        data-pane-compact={value.isCompactPane ? "true" : undefined}
      >
        {children}
      </div>
    </PaneLayoutContext.Provider>
  );
}

export function usePaneLayout(): PaneLayoutValue {
  return useContext(PaneLayoutContext);
}
