/**
 * The colour theme: follow the system, or pin light or dark. The choice is kept in this browser's
 * localStorage and set as `data-theme` on <html>, which src/styles/tokens.css reads.
 */
import { createSignal } from "solid-js";

export type Theme = "system" | "light" | "dark";

export const THEMES: readonly Theme[] = ["system", "light", "dark"];

export const THEME_KEY = "tailory-theme";

/** The browser bar's colour for each theme: the page canvas. */
export const THEME_COLORS = { light: "#f4f3ef", dark: "#141518" } as const;

/**
 * The theme this page shows. "system" on the server and until the browser reads the saved choice,
 * so both sides render the same page.
 */
const [theme, show] = createSignal<Theme>("system");

export { theme };

/** The colour for the theme-color tag that matches `scheme`, honouring a pinned theme. */
export const themeColor = (scheme: "light" | "dark") => {
  const pinned = theme();
  return THEME_COLORS[pinned === "system" ? scheme : pinned];
};

const isTheme = (value: unknown): value is Theme =>
  typeof value === "string" && (THEMES as readonly string[]).includes(value);

/** The saved theme, or "system" when there is none or storage is blocked. */
export function readTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return isTheme(saved) ? saved : "system";
  } catch {
    return "system";
  }
}

const apply = (next: Theme) => {
  if (next === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = next;
  show(next);
};

/** Shows the saved theme, and follows it when another tab changes it. Returns what stops that. */
export const followTheme = () => {
  const onStorage = () => apply(readTheme());
  onStorage();
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
};

/** Applies a theme to the page and saves it. */
export function setTheme(next: Theme) {
  apply(next);
  try {
    if (next === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, next);
  } catch {
    // Storage blocked: the theme holds until the page reloads.
  }
}

/**
 * Runs in <head> before the first paint, so a pinned theme never flashes the other one. Kept
 * tiny and dependency-free; it reads the same key as readTheme. The theme-color tags and the
 * Theme control of Settings come later in the page, and the server drew both for "system", so it
 * sets them once the document has been read.
 */
export const THEME_SCRIPT = `try{var t=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(t==="light"||t==="dark"){var c=${JSON.stringify(THEME_COLORS)}[t],d=document;d.documentElement.dataset.theme=t;d.addEventListener("DOMContentLoaded",function(){d.querySelectorAll('meta[name="theme-color"]').forEach(function(m){m.content=c});var i=d.querySelector('[aria-label="Theme"] input[value="'+t+'"]');if(i)i.checked=true})}}catch(e){}`;
