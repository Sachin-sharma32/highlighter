import shadowCss from "./content.css?inline";

const HOST_ID = "marginalia-host";
const HOST_STYLE_ID = "marginalia-host-style";
const MARK_STYLE_ID = "marginalia-mark-style";

const HOST_CSS = `
  .marginalia-host {
    all: initial;
    position: fixed;
    z-index: 2147483647;
    top: 0;
    left: 0;
    pointer-events: none;
  }
`;

const MARK_CSS = `
marg-hl.marg-h,
mark.marg-h,
.marg-h {
  display: inline !important;
  position: static !important;
  float: none !important;
  clear: none !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  outline: 0 !important;
  width: auto !important;
  height: auto !important;
  min-width: 0 !important;
  max-width: none !important;
  min-height: 0 !important;
  max-height: none !important;
  vertical-align: baseline !important;
  line-height: inherit !important;
  white-space: inherit !important;
  overflow: visible !important;
  box-sizing: content-box !important;
  border-radius: 2px !important;
  background-image: none !important;
  background-clip: border-box !important;
  -webkit-box-decoration-break: clone !important;
  box-decoration-break: clone !important;
  cursor: pointer !important;
  transition: filter 120ms ease !important;
}
marg-hl.marg-h:hover,
mark.marg-h:hover,
.marg-h:hover {
  filter: brightness(0.95) !important;
}
marg-hl-group {
  display: inline !important;
  position: static !important;
  float: none !important;
  clear: none !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  outline: 0 !important;
  background: transparent !important;
  width: auto !important;
  height: auto !important;
  vertical-align: baseline !important;
  line-height: inherit !important;
  white-space: inherit !important;
  overflow: visible !important;
  box-sizing: content-box !important;
}
@keyframes marginalia-pulse {
  0%, 100% {
    outline: 2px solid transparent;
    outline-offset: 2px;
  }
  50% {
    outline: 2px solid oklch(65% 0.16 45 / 0.85);
    outline-offset: 2px;
  }
}
marg-hl.marg-h.marginalia-focused,
mark.marg-h.marginalia-focused,
.marg-h.marginalia-focused {
  animation: marginalia-pulse 0.9s ease-in-out 2 !important;
}
`;

let shadowHost: HTMLElement | null = null;
let shadowRoot: ShadowRoot | null = null;
let positionStyleEl: HTMLStyleElement | null = null;

function injectStyle(id: string, css: string) {
  if (document.getElementById(id)) return;
  const el = document.createElement("style");
  el.id = id;
  el.textContent = css;
  (document.head || document.documentElement).appendChild(el);
}

export function ensureMarkStyles() {
  injectStyle(MARK_STYLE_ID, MARK_CSS);
}

function ensureHostStyles() {
  injectStyle(HOST_STYLE_ID, HOST_CSS);
  ensureMarkStyles();
}

export function getShadow(): ShadowRoot {
  if (shadowRoot) return shadowRoot;
  ensureHostStyles();

  shadowHost = document.createElement("div");
  shadowHost.id = HOST_ID;
  shadowHost.className = "marginalia-host";
  document.documentElement.appendChild(shadowHost);
  shadowRoot = shadowHost.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = shadowCss;
  shadowRoot.appendChild(style);

  positionStyleEl = document.createElement("style");
  positionStyleEl.id = "marginalia-position-style";
  shadowRoot.appendChild(positionStyleEl);

  return shadowRoot;
}

export function setToolbarPositionRule(
  left: number,
  top: number,
  placement: "above" | "below" = "above",
) {
  if (!positionStyleEl) return;
  const translateY = placement === "above" ? "-100%" : "0";
  positionStyleEl.textContent = `#marginalia-toolbar{left:${left}px;top:${top}px;transform:translate(-50%, ${translateY});}`;
}

export function createInlineShadow(parent: Element): {
  host: HTMLElement;
  shadowRoot: ShadowRoot;
} {
  const host = document.createElement("div");
  host.className = "marginalia-inline-host";
  host.style.all = "initial";
  host.style.display = "block";
  host.style.width = "100%";
  parent.appendChild(host);
  const shadowRoot = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = shadowCss;
  shadowRoot.appendChild(style);
  return { host, shadowRoot };
}

export function clearToolbarPositionRule() {
  if (!positionStyleEl) return;
  positionStyleEl.textContent = "";
}

export function isInsideShadowHost(target: EventTarget | null): boolean {
  return Boolean((target as Element | null)?.closest?.(`#${HOST_ID}`));
}
