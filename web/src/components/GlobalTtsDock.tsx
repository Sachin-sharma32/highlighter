import { useLocation, useNavigate } from "react-router-dom";
import { useTtsAudio } from "@/contexts/TtsAudioContext";
import { NoteTtsDock } from "@/components/NoteDetail/NoteTtsDock";
import { providerBadgeLabel } from "@/lib/tts/cloudTts";
import { useIsMobile } from "@/hooks/useIsMobile";
import { isMobileDetailPath } from "@/lib/mobileNav";
import { useAppStore } from "@/store";

export function GlobalTtsDock() {
  const location = useLocation();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const setSelectedNote = useAppStore((s) => s.setSelectedNote);
  const ankiStudyActive = useAppStore((s) => s.ankiStudyActive);
  const tts = useTtsAudio();

  if (!tts.source || tts.status === "idle") return null;

  const isOnBookReader = /^\/books\/[^/]+$/.test(location.pathname);
  const isDetailHiddenTabBar =
    isMobileDetailPath(location.pathname) || ankiStudyActive;

  const sourceLabel =
    tts.source.kind === "book" ? tts.source.bookTitle : tts.source.title;
  const sourceMeta =
    tts.source.kind === "book"
      ? `Ch ${tts.source.chapterIndex + 1}`
      : undefined;
  const sourceId =
    tts.source.kind === "book" ? tts.source.bookId : tts.source.noteId;

  const handleJumpToSource = () => {
    const src = tts.source;
    if (!src) return;
    if (src.kind === "note") {
      setSelectedNote(src.noteId);
      if (location.pathname !== src.route) {
        navigate(src.route);
      } else {
        tts.focusCurrentWord();
      }
      return;
    }

    // Book source: trigger chapter/page focus inside BookReader and navigate if needed.
    tts.requestJumpToActiveBook();
    if (location.pathname !== src.route) {
      navigate(src.route);
    } else {
      tts.focusCurrentWord();
    }
  };

  // On iPhone, dock seamlessly above the Bottom Tab Bar on root screens,
  // or cleanly clear of the reader/editor bottom toolbar on detail views.
  const mobileClass = isDetailHiddenTabBar
    ? isOnBookReader
      ? "bottom-[calc(env(safe-area-inset-bottom,0px)+68px)]"
      : "bottom-[calc(env(safe-area-inset-bottom,0px)+58px)]"
    : "bottom-[calc(var(--ios-tabbar-height)+env(safe-area-inset-bottom,0px)+8px)]";

  return (
    <NoteTtsDock
      status={tts.status}
      paragraphIndex={tts.paragraphIndex}
      paragraphCount={tts.paragraphCount}
      loadProgress={tts.loadProgress}
      speed={tts.speed}
      backend={tts.backend}
      error={tts.error}
      onTogglePlayPause={tts.togglePlayPause}
      onStop={tts.stop}
      onNextParagraph={tts.nextParagraph}
      onSpeedChange={tts.setSpeed}
      providerLabel={providerBadgeLabel(tts.activeProvider)}
      sourceKind={tts.source.kind}
      sourceId={sourceId}
      sourceLabel={sourceLabel}
      sourceMeta={sourceMeta}
      showSourceChip={isMobile ? true : !tts.isSourceVisible}
      onJumpToSource={handleJumpToSource}
      className={
        isMobile ? mobileClass : isOnBookReader ? "bottom-14" : "bottom-5"
      }
    />
  );
}
