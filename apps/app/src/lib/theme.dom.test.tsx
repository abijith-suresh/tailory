import { flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import { readTheme, setTheme, THEME_KEY, THEME_SCRIPT, themeColor } from "./theme";

describe("theme", () => {
  afterEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });

  it("pins light or dark on <html> and keeps it in this browser", () => {
    expect(readTheme()).toBe("system");
    setTheme("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(readTheme()).toBe("dark");
    setTheme("system");
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(localStorage.getItem(THEME_KEY)).toBeNull();
  });

  it("ignores a saved value it doesn't know", () => {
    localStorage.setItem(THEME_KEY, "sepia");
    expect(readTheme()).toBe("system");
  });

  it("sets the saved theme before the page paints", () => {
    localStorage.setItem(THEME_KEY, "light");
    new Function(THEME_SCRIPT)();
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("colours the browser bar for a pinned theme, whatever the system says", () => {
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.media = "(prefers-color-scheme: dark)";
    meta.content = "#141518";
    document.head.append(meta);
    localStorage.setItem(THEME_KEY, "light");
    new Function(THEME_SCRIPT)();
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(meta.content).toBe("#f4f3ef");
    meta.remove();

    setTheme("light");
    flush();
    expect(themeColor("dark")).toBe("#f4f3ef");
    setTheme("system");
    flush();
    expect(themeColor("dark")).toBe("#141518");
    expect(themeColor("light")).toBe("#f4f3ef");
  });
});
