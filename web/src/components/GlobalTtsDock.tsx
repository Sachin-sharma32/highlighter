import { useLocation, useNavigate } from "react-router-dom";
import { useTtsAudio } from "@/contexts/TtsAudioContext";
import { NoteTtsDock } from "@/components/NoteDetail/NoteTtsDock";
import { providerBadgeLabel } from "@/lib/tts/cloudTts";
import { useAppStore } from "@/store";

export function GlobalTtsDock() {
  const location = useLocation();
  const navigate = useNavigate();
  const setSelectedNote = useAppStore((s) => s.setSelectedNote);
  const tts = useTtsAudio();

  if (!tts.source || tts.status === "idle") return null;

  const isOnBookReader = /^\/books\/[^/]+$/.test(location.pathname);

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
      showSourceChip={!tts.isSourceVisible}
      onJumpToSource={handleJumpToSource}
      className={isOnBookReader ? "bottom-14" : "bottom-5"}
    />
  );
}
