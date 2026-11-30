import { createSignal, flush } from "solid-js";
import { describe, expect, it } from "vitest";

import { mount } from "../testing/dom";
import { Field } from "./Field";

describe("Field", () => {
  it("shows an error under the input only while there is one, tied to the input", () => {
    const [error, setError] = createSignal<string>();
    mount(() => <Field id="email" label="Email" error={error()} />);
    const input = document.getElementById("email") as HTMLInputElement;
    expect(document.querySelector(".field__error")).toBeNull();
    expect(input.hasAttribute("aria-invalid")).toBe(false);

    setError("Enter an email address, like you@example.com");
    flush();
    const shown = document.getElementById("email-error");
    expect(shown?.textContent).toBe("Enter an email address, like you@example.com");
    expect(shown?.previousElementSibling).toBe(input);
    expect(input.getAttribute("aria-describedby")).toBe("email-error");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.querySelector("label[for=email]")?.className).toBe("field__label");

    setError(undefined);
    flush();
    expect(document.getElementById("email-error")).toBeNull();
    expect(input.hasAttribute("aria-describedby")).toBe(false);
  });
});
