import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { createStore, flush, snapshot } from "solid-js";
import { describe, expect, it } from "vitest";

import { click, mount, type } from "../../testing/dom";
import { Toaster } from "../Toaster";
import { BasicsPane } from "./ProfilePanes";

/** The profile's basics with one link, as an import brings in: a network and a username. */
function open() {
  const [resume, setResume] = createStore<ResumeSchema>({
    ...structuredClone(EMPTY_RESUME),
    basics: {
      ...EMPTY_RESUME.basics,
      profiles: [{ id: "skype", network: "Skype", username: "maya.f", url: "" }],
    },
  });
  mount(() => (
    <>
      <BasicsPane resume={resume} edit={(change) => setResume(change)} />
      <Toaster />
    </>
  ));
  return {
    links: () => snapshot(resume).basics.profiles,
    input: () => document.getElementById("link-skype") as HTMLInputElement,
    button: (name: string) =>
      [...document.querySelectorAll("button")].find(
        (button) => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === name
      ),
  };
}

describe("a link with a username and no address", () => {
  it("shows both, and keeps the network when an address is typed and cleared", () => {
    const { links, input } = open();
    expect(input().placeholder).toBe("Skype: maya.f");

    type(input(), "https://example.com/maya");
    type(input(), "");
    flush();

    expect(links()?.[0]).toMatchObject({ network: "Skype", username: "maya.f", url: "" });
  });

  it("comes back with Undo after it is removed", () => {
    const { links, button } = open();

    click(button("Remove link 1"));
    expect(links()).toEqual([]);
    expect(document.body.textContent).toContain("Removed Skype: maya.f");
    click(button("Undo"));

    expect(links()).toEqual([{ id: "skype", network: "Skype", username: "maya.f", url: "" }]);
  });
});
