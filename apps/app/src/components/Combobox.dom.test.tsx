import { createSignal, flush } from "solid-js";
import { describe, expect, it } from "vitest";

import { click, mount, press, type } from "../testing/dom";
import { CountryPicker, filterOptions } from "./Combobox";

function Picker(props: { initial?: string }) {
  const [country, setCountry] = createSignal<string | undefined>(props.initial);
  return (
    <>
      <CountryPicker id="country" value={country()} onChange={setCountry} />
      <output id="value">{country() ?? ""}</output>
    </>
  );
}

const input = () => document.getElementById("country") as HTMLInputElement;
const value = () => document.getElementById("value")?.textContent;
const options = () =>
  [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent?.slice(2));
const active = () => document.getElementById(input().getAttribute("aria-activedescendant") ?? "");

describe("a country typed by name", () => {
  it.each([
    ["India", "IN"],
    ["Guinea", "GN"],
    ["Sudan", "SD"],
    ["Samoa", "WS"],
  ])("takes %s itself on Enter, not a longer name with it in", (name, code) => {
    const { dispose, container } = mount(() => <Picker />);
    input().focus();
    type(input(), name);
    press("Enter");

    expect(value()).toBe(code);
    dispose();
    container.remove();
  });
});

describe("filterOptions", () => {
  const list = [
    { value: "DE", label: "Germany", badge: "DE" },
    { value: "NG", label: "Nigeria", badge: "NG" },
    { value: "CI", label: "Côte d’Ivoire", badge: "CI" },
    { value: "GE", label: "Georgia", badge: "GE" },
  ];

  it("puts word starts before matches inside a word", () => {
    expect(filterOptions(list, "ger").map((o) => o.label)).toEqual(["Germany", "Nigeria"]);
  });

  it("matches a code exactly, first, and ignores accents", () => {
    expect(filterOptions(list, "ge").map((o) => o.value)[0]).toBe("GE");
    expect(filterOptions(list, "cote").map((o) => o.value)).toEqual(["CI"]);
  });
});

describe("CountryPicker", () => {
  it("is a combobox that shows the chosen country and its code", () => {
    mount(() => <Picker initial="PT" />);
    expect(input().getAttribute("role")).toBe("combobox");
    expect(input().getAttribute("aria-expanded")).toBe("false");
    expect(input().value).toBe("Portugal");
    expect(document.querySelector(".combobox__badge")?.textContent).toBe("PT");
    expect(document.querySelector('label[for="country"]')?.textContent).toBe("Country");
  });

  it("filters as you type and chooses with the arrows and Enter", () => {
    mount(() => <Picker initial="PT" />);
    input().focus();
    type(input(), "ger");
    expect(input().getAttribute("aria-expanded")).toBe("true");
    expect(options()[0]).toBe("Germany");
    expect(options()).toContain("Nigeria");
    expect(active()?.textContent).toContain("Germany");

    press("ArrowDown");
    expect(active()?.textContent).toContain(options()[1]);
    press("ArrowUp");
    expect(active()?.textContent).toContain("Germany");

    const enter = press("Enter");
    expect(enter.defaultPrevented).toBe(true);
    expect(value()).toBe("DE");
    expect(input().value).toBe("Germany");
    expect(input().getAttribute("aria-expanded")).toBe("false");
  });

  it("says how many countries match, from a live region that is always there", () => {
    mount(() => <Picker initial="PT" />);
    const live = document.querySelector('.combobox [aria-live="polite"]');
    expect(live?.textContent).toBe("");
    input().focus();
    type(input(), "germany");
    expect(live?.textContent).toBe("1 match");
    type(input(), "ger");
    expect(live?.textContent).toMatch(/^\d+ matches$/);
    type(input(), "zzz");
    expect(live?.textContent).toBe("No matches");
    press("Escape");
    expect(live?.textContent).toBe("");
  });

  it("puts the choice back on Escape", () => {
    mount(() => <Picker initial="PT" />);
    input().focus();
    type(input(), "fra");
    press("Escape");
    expect(input().value).toBe("Portugal");
    expect(value()).toBe("PT");
    expect(input().getAttribute("aria-expanded")).toBe("false");
  });

  it("keeps an Escape it handles from the dialog around it", () => {
    mount(() => <Picker initial="PT" />);
    let reached = false;
    document.body.addEventListener("keydown", () => {
      reached = true;
    });
    input().focus();
    type(input(), "fra");
    const closing = press("Escape");
    expect(closing.defaultPrevented).toBe(true);
    expect(reached).toBe(false);
    // With nothing open, Escape is the dialog's again.
    press("Escape");
    expect(reached).toBe(true);
  });

  it("chooses with a click", () => {
    mount(() => <Picker />);
    input().focus();
    type(input(), "japan");
    click(document.querySelector('[role="option"]'));
    expect(value()).toBe("JP");
  });

  it("keeps an exact name or code typed before leaving, and nothing else", () => {
    mount(() => <Picker initial="PT" />);
    input().focus();
    type(input(), "es");
    input().blur();
    flush();
    expect(value()).toBe("ES");

    input().focus();
    type(input(), "nowhere");
    input().blur();
    flush();
    expect(value()).toBe("ES");
    expect(input().value).toBe("Spain");
  });
});

describe("an emptied CountryPicker", () => {
  const empty = () => {
    mount(() => <Picker initial="GB" />);
    input().focus();
    type(input(), "");
  };

  it.each(["Tab", "Enter"])("saves no country on %s", (key) => {
    empty();
    press(key);
    expect(value()).toBe("");
    expect(input().value).toBe("");
  });

  it("saves no country on blur", () => {
    empty();
    input().blur();
    flush();
    expect(value()).toBe("");
  });

  it("chooses nothing on Enter from a list nobody has moved through", () => {
    mount(() => <Picker />);
    input().focus();
    click(input());
    press("Enter");
    expect(value()).toBe("");
  });
});
