import { createSignal } from "solid-js";
import { describe, expect, it } from "vitest";

import { click, mount, press, settle } from "../testing/dom";
import { MonthPicker } from "./MonthPicker";

function Picker(props: { initial: string }) {
  const [value, setValue] = createSignal(props.initial);
  return (
    <>
      <MonthPicker id="start" label="Start" value={value()} onChange={setValue} />
      <output id="value">{value()}</output>
    </>
  );
}

const button = () => document.getElementById("start") as HTMLButtonElement;
const value = () => document.getElementById("value")?.textContent;
const month = (name: string) =>
  document.querySelector<HTMLButtonElement>(`.month-panel__month[aria-label="${name}"]`);
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

describe("MonthPicker", () => {
  it("shows the stored date and picks a month from the year it opens on", async () => {
    const { dispose } = mount(() => <Picker initial="Jun 2019" />);
    expect(button().textContent).toContain("Jun 2019");
    click(button());
    expect(button().getAttribute("aria-expanded")).toBe("true");
    expect(month("June 2019")?.getAttribute("aria-pressed")).toBe("true");
    click(month("September 2019"));
    expect(value()).toBe("Sep 2019");
    expect(button().getAttribute("aria-expanded")).toBe("false");
    await frame();
    dispose();
  });

  it("moves through months with the arrow keys, across years", async () => {
    const { dispose } = mount(() => <Picker initial="Jan 2020" />);
    click(button());
    await frame();
    expect(document.activeElement).toBe(month("January 2020"));
    press("ArrowLeft");
    await frame();
    expect(document.activeElement).toBe(month("December 2019"));
    press("Enter");
    click(document.activeElement);
    expect(value()).toBe("Dec 2019");
    dispose();
  });

  it("closes on Escape without closing a dialog around it, and goes back to its button", async () => {
    const { dispose } = mount(() => <Picker initial="Jan 2020" />);
    let reached = false;
    document.body.addEventListener("keydown", () => {
      reached = true;
    });
    click(button());
    await frame();
    const closing = press("Escape");
    expect(closing.defaultPrevented).toBe(true);
    expect(reached).toBe(false);
    expect(button().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button());
    dispose();
  });

  it("keeps Tab inside the panel", async () => {
    const { dispose } = mount(() => <Picker initial="Jan 2020" />);
    click(button());
    await frame();
    const previous = document.querySelector<HTMLElement>('[aria-label="Previous year"]');
    const clear = document.querySelector<HTMLElement>(".month-panel__clear");
    clear?.focus();
    expect(press("Tab").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(previous);
    expect(press("Tab", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(clear);
    dispose();
  });

  it("gives focus back to its button on light dismiss", async () => {
    const { dispose } = mount(() => <Picker initial="Jan 2020" />);
    click(button());
    await frame();
    expect(document.activeElement).toBe(month("January 2020"));
    // The browser hides it on a click outside or its own Escape.
    document.querySelector<HTMLElement>(".month-panel")?.hidePopover();
    await settle();
    expect(button().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button());
    dispose();
  });

  it("reads older dates, and Clear empties it", () => {
    const { dispose } = mount(() => <Picker initial="2021-03" />);
    expect(button().textContent).toContain("Mar 2021");
    click(button());
    click(document.querySelector(".month-panel__clear"));
    expect(value()).toBe("");
    dispose();
  });
});
