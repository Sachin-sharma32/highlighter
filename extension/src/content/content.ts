import { isDashboardUrl } from "../lib/dashboard";
import { readMarginaliaTarget } from "../lib/urls";

import "virtual:click-to-component/client";
import {
  focusHighlight,
  repaintHighlights,
  resetRepaintState,
  scheduleRepaintRetry,
  setMarkClickHandler,
} from "./marks";
import { attachMessageListener } from "./messages";
import { attachSelectionListeners } from "./selection";
import { ensureTodoWidget } from "./todo";
import { isInsideShadowHost } from "./shadow";
import { bootstrapSettings } from "./settings";
import { openEditCardFromMark, scheduleToolbarPosition } from "./toolbar";
import {
  mountYouTubePlayerButton,
  positionYouTubePlayerButton,
  scheduleYouTubePlayerButtonMount,
} from "./youtube";

// The floating todo widget is available on every page, including the dashboard.
ensureTodoWidget();

if (!isDashboardUrl(location.href) && document.body) {
  bootstrapSettings();
  setMarkClickHandler((mark) => void openEditCardFromMark(mark));
  attachSelectionListeners();
  attachMessageListener();

  let lastUrl = location.href;
  const handlePossibleUrlChange = () => {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    resetRepaintState();
    void repaintHighlights();
    scheduleYouTubePlayerButtonMount();
  };

  window.addEventListener("popstate", handlePossibleUrlChange);
  window.addEventListener("hashchange", handlePossibleUrlChange);

  window.addEventListener(
    "scroll",
    () => {
      scheduleToolbarPosition();
      positionYouTubePlayerButton();
    },
    true,
  );

  window.addEventListener("resize", () => {
    scheduleToolbarPosition();
    positionYouTubePlayerButton();
    scheduleYouTubePlayerButtonMount();
  });

  window.addEventListener("yt-navigate-finish", () => {
    handlePossibleUrlChange();
    scheduleYouTubePlayerButtonMount();
  });
  window.addEventListener(
    "yt-page-data-updated",
    scheduleYouTubePlayerButtonMount,
  );

  const observer = new MutationObserver((mutations) => {
    if (mutations.some((m) => isInsideShadowHost(m.target))) return;
    handlePossibleUrlChange();
    scheduleRepaintRetry();
    positionYouTubePlayerButton();
    scheduleYouTubePlayerButtonMount();
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  repaintHighlights()
    .then(() => {
      mountYouTubePlayerButton();
      const hashId = readMarginaliaTarget(location.href);
      if (hashId) {
        requestAnimationFrame(() => {
          void focusHighlight(hashId);
        });
      }
    })
    .catch(() => {});
}
