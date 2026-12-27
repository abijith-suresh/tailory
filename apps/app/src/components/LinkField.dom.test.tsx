import { createSignal, flush } from "solid-js";
import { describe, expect, it } from "vitest";

import { mount, type } from "../testing/dom";
import { LinkField } from "./LinkField";

describe("LinkField", () => {
  it("names the site as you type and ties the name to the field", () => {
    const [value, setValue] = createSignal("");
    mount(() => <LinkField id="link" label="Link" value={value()} onInput={setValue} />);
    const input = document.getElementById("link") as HTMLInputElement;
    expect(document.querySelector(".link-input__site")).toBeNull();

    type(input, "github.com/ada");
    const site = document.querySelector(".link-input__site");
    expect(site?.textContent).toBe("GitHub");
    expect(site?.hasAttribute("data-known")).toBe(true);
    expect(input.getAttribute("aria-describedby")).toBe(site?.id);
    expect(value()).toBe("github.com/ada");

    type(input, "https://ada.dev");
    expect(document.querySelector(".link-input__site")?.textContent).toBe("Website");
  });

  it("follows the value when it changes from outside, as on undo or import", () => {
    const [value, setValue] = createSignal("https://github.com/ada");
    mount(() => <LinkField id="outside" label="Link" value={value()} onInput={setValue} />);
    expect(document.querySelector(".link-input__site")?.textContent).toBe("GitHub");

    setValue("linkedin.com/in/ada");
    flush();
    expect(document.querySelector(".link-input__site")?.textContent).toBe("LinkedIn");
  });

  it("shows an error under the box and marks the input", () => {
    mount(() => (
      <LinkField
        id="bad"
        label="Link"
        value="nope"
        error="Enter a web address"
        onInput={() => {}}
      />
    ));
    const input = document.getElementById("bad") as HTMLInputElement;
    expect(document.querySelector(".link-input + .field__error")?.textContent).toBe(
      "Enter a web address"
    );
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("bad-site bad-error");
  });

  it("says what is wrong once it is left, and stops once it is right", () => {
    const [value, setValue] = createSignal("");
    mount(() => <LinkField id="left" label="Link" value={value()} onInput={setValue} />);
    const input = document.getElementById("left") as HTMLInputElement;
    const problem = () => document.querySelector(".field__error")?.textContent ?? "";
    type(input, "mailto:ada@ada.dev");
    expect(problem()).toBe("");
    input.dispatchEvent(new FocusEvent("blur"));
    flush();
    expect(problem()).toBe("Enter a web address, like github.com/you");
    type(input, "ada.dev");
    expect(problem()).toBe("");
    type(input, "ada.dev and");
    expect(problem()).toBe("");
  });
});
