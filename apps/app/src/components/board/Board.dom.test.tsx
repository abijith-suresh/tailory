import { localDay } from "@tailory/core";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearToasts, toasts } from "../../lib/toast";
import type { ApplicationRow } from "../../server/pages";
import { click, mount, press, type } from "../../testing/dom";

const server = vi.hoisted(() => ({
  changeApplication: vi.fn(),
  undoLoggedChange: vi.fn(),
  getCardPrint: vi.fn(),
  newApplication: vi.fn(),
}));

vi.mock("../../server/functions", () => server);
vi.mock("../../server/review-functions", () => server);
// The address's query, as useSearchParams sees it.
const router = vi.hoisted(() => ({
  params: {} as Record<string, string | undefined>,
  setParams: vi.fn(),
}));
vi.mock("@solidjs/router", () => ({
  useNavigate: () => vi.fn(),
  useSearchParams: () => [router.params, router.setParams],
}));

const { Board } = await import("./Board");

const day = 24 * 60 * 60 * 1000;
const TODAY = localDay(new Date());
const row = (id: string, company: string, overrides: Partial<ApplicationRow> = {}) => ({
  id,
  company,
  role: "Frontend engineer",
  status: "drafting" as const,
  outcome: null,
  offer: false,
  archived: false,
  statusChangedAt: new Date(Date.now() - day).toISOString(),
  postingUrl: null,
  appliedAt: null,
  closedAt: null,
  nextStep: null,
  updatedAt: new Date(Date.now() - day).toISOString(),
  waiting: null,
  print: id,
  ...overrides,
});

const ROWS: ApplicationRow[] = [
  row("orbital", "Orbital Maps"),
  row("lumen", "Lumen Health", { status: "applied" }),
  row("quarry", "Quarry Commerce", { status: "closed", outcome: "withdrawn", archived: true }),
];

const columnOf = (company: string) =>
  [...document.querySelectorAll<HTMLElement>(".board-card")]
    .find((card) => card.querySelector(".board-card__link")?.textContent === company)
    ?.closest<HTMLElement>("[data-column]")?.dataset.column;

const link = (company: string) =>
  [...document.querySelectorAll<HTMLElement>(".board-card__link")].find(
    (element) => element.textContent === company
  ) as HTMLElement;

const messages = () => toasts().filter((item) => !item.leaving);

/** Lets the optimistic move, the save and the slide settle. */
const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    flush();
  }
};

describe("Board", () => {
  beforeEach(() => {
    server.getCardPrint.mockResolvedValue(null);
    server.changeApplication.mockResolvedValue({
      ok: true,
      value: { changeId: "change-1", statusChangedAt: new Date().toISOString(), waiting: null },
    });
    server.undoLoggedChange.mockResolvedValue({ ok: true, value: undefined });
  });

  afterEach(() => {
    clearToasts();
    document.body.replaceChildren();
    router.params = {};
    vi.clearAllMocks();
  });

  it("moves a card with the keyboard, saves it, and offers Undo", async () => {
    mount(() => <Board rows={ROWS} today={TODAY} />);
    link("Orbital Maps").focus();
    press(" ");
    expect(document.querySelector(".board-card--lifted")).not.toBeNull();
    press("ArrowRight");
    await settle();
    expect(columnOf("Orbital Maps")).toBe("applied");
    expect(document.activeElement?.textContent).toBe("Orbital Maps");
    press(" ");
    await settle();
    expect(server.changeApplication).toHaveBeenCalledWith("orbital", {
      type: "status",
      status: "applied",
      today: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
    });
    expect(columnOf("Orbital Maps")).toBe("applied");
    expect(messages().map((item) => item.message)).toEqual(["Orbital Maps moved to Applied"]);

    messages()[0]?.action?.run();
    await settle();
    expect(server.undoLoggedChange).toHaveBeenCalledWith("change-1");
    expect(columnOf("Orbital Maps")).toBe("drafting");
  });

  it("puts a card back with Escape", async () => {
    mount(() => <Board rows={ROWS} today={TODAY} />);
    link("Orbital Maps").focus();
    press(" ");
    press("ArrowRight");
    await settle();
    press("Escape");
    await settle();
    expect(columnOf("Orbital Maps")).toBe("drafting");
    expect(server.changeApplication).not.toHaveBeenCalled();
  });

  it("snaps the card back and says why when the save fails", async () => {
    server.changeApplication.mockResolvedValue({ ok: false, error: "Couldn't reach Tailory." });
    mount(() => <Board rows={ROWS} today={TODAY} />);
    link("Lumen Health").focus();
    press(" ");
    press("ArrowRight");
    await settle();
    press("Enter");
    await settle();
    expect(columnOf("Lumen Health")).toBe("applied");
    const [error] = messages();
    expect(error?.tone).toBe("error");
    expect(error?.message).toBe("Couldn’t move Lumen Health. Couldn't reach Tailory.");
    expect(error?.action?.label).toBe("Try again");
  });

  it("asks how it ended before closing, and cancelling leaves it where it was", async () => {
    mount(() => <Board rows={ROWS} today={TODAY} />);
    link("Lumen Health").focus();
    press(" ");
    press("ArrowRight");
    press("ArrowRight");
    await settle();
    press(" ");
    await settle();
    const dialog = [...document.querySelectorAll("dialog")].find(
      (element) => element.querySelector(".bar__title")?.textContent === "How did it end?"
    );
    expect(dialog?.hasAttribute("open")).toBe(true);
    expect(server.changeApplication).not.toHaveBeenCalled();

    const cancel = [...(dialog?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "Cancel"
    );
    click(cancel);
    await settle();
    expect(columnOf("Lumen Health")).toBe("applied");

    link("Lumen Health").focus();
    press(" ");
    press("ArrowRight");
    press("ArrowRight");
    await settle();
    press(" ");
    await settle();
    const rejected = [...document.querySelectorAll("dialog button")].find(
      (button) => button.textContent === "Rejected"
    );
    click(rejected);
    await settle();
    expect(server.changeApplication).toHaveBeenCalledWith("lumen", {
      type: "status",
      status: "closed",
      outcome: "rejected",
      today: expect.any(String),
    });
    expect(columnOf("Lumen Health")).toBe("closed");
    expect(document.querySelector('[data-column="closed"] .board-card__tags')?.textContent).toBe(
      "Rejected"
    );
  });

  it("searches with /, and shows archived cards from View", async () => {
    mount(() => <Board rows={ROWS} today={TODAY} />);
    const search = document.querySelector<HTMLInputElement>('input[type="search"]');
    press("/", {}, document.body);
    expect(document.activeElement).toBe(search);
    const live = document.querySelector('.bar ~ [aria-live="polite"]');
    expect(live?.textContent).toBe("");
    type(search as HTMLInputElement, "lumen");
    await settle();
    expect(document.querySelectorAll(".board-card")).toHaveLength(1);
    expect(live?.textContent).toBe("1 application matches");
    type(search as HTMLInputElement, "nothing like it");
    await settle();
    expect(live?.textContent).toBe("No application's company or role contains “nothing like it”.");
    type(search as HTMLInputElement, "");
    await settle();
    expect(live?.textContent).toBe("");
    expect(columnOf("Quarry Commerce")).toBeUndefined();

    const view = [...document.querySelectorAll<HTMLButtonElement>(".menu-trigger")].find(
      (button) => button.getAttribute("aria-label") === "View"
    );
    click(view);
    const archived = [...document.querySelectorAll('[role="menuitemcheckbox"]')].find((item) =>
      item.textContent?.startsWith("Show archived (1)")
    );
    click(archived);
    await settle();
    expect(columnOf("Quarry Commerce")).toBe("closed");
    expect(view?.hasAttribute("data-active")).toBe(true);
    expect(router.setParams).toHaveBeenLastCalledWith(
      { archived: "1" },
      { replace: true, scroll: false }
    );
  });

  it("keeps the search and Show archived in the address", async () => {
    router.params = { q: "quarry", archived: "1" };
    mount(() => <Board rows={ROWS} today={TODAY} />);
    const search = document.querySelector<HTMLInputElement>('input[type="search"]');
    expect(search?.value).toBe("quarry");
    expect(document.querySelectorAll(".board-card")).toHaveLength(1);
    expect(columnOf("Quarry Commerce")).toBe("closed");

    type(search as HTMLInputElement, "lumen");
    expect(router.setParams).toHaveBeenLastCalledWith(
      { q: "lumen" },
      { replace: true, scroll: false }
    );
  });

  it("clears the search with its button, and puts the caret back", async () => {
    mount(() => <Board rows={ROWS} today={TODAY} />);
    const search = document.querySelector<HTMLInputElement>('input[type="search"]');
    expect(document.querySelector('[aria-label="Clear search"]')).toBeNull();
    type(search as HTMLInputElement, "lumen");
    await settle();
    click(document.querySelector('[aria-label="Clear search"]'));
    await settle();
    expect(search?.value).toBe("");
    expect(document.activeElement).toBe(search);
    expect(document.querySelector('[aria-label="Clear search"]')).toBeNull();
    expect(router.setParams).toHaveBeenLastCalledWith(
      { q: undefined },
      { replace: true, scroll: false }
    );
  });

  it("archives from the card's menu, with Undo", async () => {
    mount(() => <Board rows={ROWS} today={TODAY} />);
    const more = document.querySelector<HTMLButtonElement>(
      '[aria-label="Actions for Orbital Maps"]'
    );
    click(more);
    const archive = [...document.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent === "Archive"
    );
    click(archive);
    await settle();
    expect(server.changeApplication).toHaveBeenCalledWith("orbital", {
      type: "archive",
      archived: true,
    });
    expect(columnOf("Orbital Maps")).toBeUndefined();
    expect(messages()[0]?.message).toBe("Orbital Maps archived");
    messages()[0]?.action?.run();
    await settle();
    expect(columnOf("Orbital Maps")).toBe("drafting");
  });
});
