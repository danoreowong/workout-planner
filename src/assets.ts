import { FONT_BASE64 } from "./font";
import { LOGO } from "./logo";
import { SCRIPT } from "./script";
import { styles } from "./style";

// The address changes whenever the content does, so browsers can keep files for good and a page never meets an old stylesheet.
function versioned(path: string, content: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < content.length; i++) hash = Math.imul(hash ^ content.charCodeAt(i), 0x01000193) >>> 0;
  return `${path}?v=${hash.toString(36)}`;
}

export const FONT_PATH = versioned("/font.woff2", FONT_BASE64);
export const LOGO_PATH = versioned("/logo.svg", LOGO);
export const SCRIPT_PATH = versioned("/app.js", SCRIPT);
const CSS = styles(FONT_PATH);
export const CSS_PATH = versioned("/style.css", CSS);

export function asset(url: URL): Response | null {
  const file = {
    "/style.css": { path: CSS_PATH, type: "text/css; charset=utf-8", body: () => CSS },
    "/app.js": { path: SCRIPT_PATH, type: "text/javascript; charset=utf-8", body: () => SCRIPT },
    "/logo.svg": { path: LOGO_PATH, type: "image/svg+xml", body: () => LOGO },
    "/font.woff2": { path: FONT_PATH, type: "font/woff2", body: () => Uint8Array.from(atob(FONT_BASE64), c => c.charCodeAt(0)) },
  }[url.pathname];
  if (!file) return null;
  const current = url.pathname + url.search === file.path;
  return new Response(file.body(), { headers: { "Content-Type": file.type, "Cache-Control": current ? "public, max-age=31536000, immutable" : "no-cache" } });
}
