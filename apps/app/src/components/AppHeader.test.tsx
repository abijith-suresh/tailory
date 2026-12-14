import { describe, expect, it } from "vitest";

import { AppHeader } from "./AppHeader";
import { isCurrent } from "./nav";
import { renderHtml } from "./render.testing";

const render = (pathname: string) => renderHtml(() => <AppHeader pathname={pathname} />);

const label = (a: Element) => a.querySelector(".app-nav__long")?.textContent;
const currentLinks = (doc: Document) =>
  [...doc.querySelectorAll('nav a[aria-current="page"]')].map(label);

describe("AppHeader", () => {
  it("marks the section you are in as the current page, and only that one", () => {
    expect(currentLinks(render("/"))).toEqual(["Applications"]);
    expect(currentLinks(render("/profile"))).toEqual(["Profile"]);
    expect(currentLinks(render("/applications/a1"))).toEqual(["Applications"]);
    expect(currentLinks(render("/settings/agents"))).toEqual(["Settings"]);
    expect(currentLinks(render("/settings"))).toEqual(["Settings"]);
    expect(currentLinks(render("/no-such-page"))).toEqual([]);
  });

  it("has the three main sections, with short labels for phones", () => {
    const doc = render("/");
    const nav = doc.querySelector("nav");
    expect(nav?.getAttribute("aria-label")).toBe("Main");
    const links = [...(nav?.querySelectorAll("a") ?? [])];
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/", "/profile", "/settings"]);
    expect(links.map(label)).toEqual(["Applications", "Profile", "Settings"]);
    expect(links[0].querySelector(".app-nav__short")?.textContent).toBe("Apps");
    // Every other link says it isn't current, so the router never marks one by its address.
    expect(links.slice(1).map((a) => a.getAttribute("aria-current"))).toEqual(["false", "false"]);
  });
});

describe("isCurrent", () => {
  it("gives Applications the pages under /applications", () => {
    expect(isCurrent("/", "/applications/abc")).toBe(true);
    expect(isCurrent("/", "/profile")).toBe(false);
    expect(isCurrent("/settings", "/settings/data")).toBe(true);
    expect(isCurrent("/settings", "/settingsx")).toBe(false);
    expect(isCurrent("/", "/applications")).toBe(false);
  });
});
