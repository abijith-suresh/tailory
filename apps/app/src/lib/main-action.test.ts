import { describe, expect, it } from "vitest";

import { type MainAction, type MainActionState, mainAction } from "./main-action";

const draft: MainActionState = {
  status: "drafting",
  archived: false,
  reviewing: false,
  prints: true,
  allLeftOut: false,
  tailored: false,
  over: false,
  canTighten: false,
};

const STATES: [string, Partial<MainActionState>, MainAction][] = [
  ["a new draft", {}, "tailor"],
  ["a tailored draft", { tailored: true }, "download"],
  ["over, and tightening fits it", { tailored: true, over: true, canTighten: true }, "tighten"],
  ["over, whatever the spacing", { tailored: true, over: true }, "leave out"],
  ["everything left out", { tailored: true, prints: false, allLeftOut: true }, "tailor"],
  ["an empty profile", { prints: false }, "go to profile"],
  ["applied", { status: "applied", tailored: true }, "download"],
  ["interviewing", { status: "interviewing" }, "download"],
  ["sent empty", { status: "applied", prints: false }, null],
  ["closed", { status: "closed", tailored: true }, null],
  ["archived while drafting", { archived: true }, null],
  ["archived and over", { archived: true, over: true, canTighten: true }, null],
  ["archived once sent", { archived: true, status: "applied" }, null],
  ["changes on a new draft", { reviewing: true }, "review"],
  ["changes on one that runs over", { reviewing: true, over: true, canTighten: true }, "review"],
  ["changes on one that was sent", { reviewing: true, status: "applied" }, "review"],
  ["changes on a closed one", { reviewing: true, status: "closed" }, "review"],
  ["changes on an archived one", { reviewing: true, archived: true }, "review"],
];

describe("an application's one main button", () => {
  it.each(STATES)("%s", (_name, state, action) => {
    expect(mainAction({ ...draft, ...state })).toBe(action);
  });
});
