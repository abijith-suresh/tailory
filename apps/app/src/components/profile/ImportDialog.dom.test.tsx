import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ImportOutcome } from "../../lib/import/import-file";
import { mount } from "../../testing/dom";
import { ImportDialog } from "./ImportDialog";

const pending: ((outcome: ImportOutcome) => void)[] = [];

vi.mock("../../lib/import/import-file", async (original) => ({
  ...(await original<typeof import("../../lib/import/import-file")>()),
  readResumeFile: () => new Promise<ImportOutcome>((resolve) => pending.push(resolve)),
}));

const found = (fileName: string): ImportOutcome => ({
  ok: true,
  preview: {
    fileName,
    kind: "json",
    resume: { basics: { name: "Sam Synthetic", email: "sam@example.invalid" } },
    ignoredFields: [],
  },
});

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
};

const pick = (name: string) => {
  const input = document.querySelector<HTMLInputElement>("dialog input[type=file]");
  if (!input) throw new Error("no file input");
  Object.defineProperty(input, "files", { configurable: true, value: [new File(["{}"], name)] });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  flush();
};

const replaceButton = () =>
  [...document.querySelectorAll("dialog button")].find((button) =>
    button.textContent?.includes("Replace")
  );

// Each test leaves its dialog open; removing it is enough, and disposing would close it and
// call onClose from inside the cleanup.
afterEach(() => {
  document.body.innerHTML = "";
  pending.length = 0;
});

describe("ImportDialog", () => {
  it("drops a read that finishes after the dialog was closed", async () => {
    const [open, setOpen] = createSignal(true);
    mount(() => (
      <ImportDialog open={open()} onClose={() => setOpen(false)} onConfirm={async () => true} />
    ));

    pick("old.json");
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    document.querySelector<HTMLButtonElement>("dialog [aria-label='Close']")?.click();
    flush();
    pending.shift()?.(found("old.json"));
    await settle();

    setOpen(true);
    flush();
    expect(replaceButton()).toBeUndefined();
    expect(document.querySelector("dialog input[type=file]")).not.toBeNull();
  });

  it("shows the preview of the file read last", async () => {
    mount(() => <ImportDialog open onClose={() => {}} onConfirm={async () => true} />);

    pick("first.json");
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    pending.shift()?.(found("first.json"));
    await settle();
    expect(replaceButton()).toBeDefined();
    expect(document.querySelector("dialog .import-found b")?.textContent).toBe("first.json");
  });
});
