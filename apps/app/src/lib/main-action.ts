import type { ApplicationStatus } from "@tailory/core";

/** What an application's one main button does. `review` is the review bar's own. */
export type MainAction =
  | "review"
  | "go to profile"
  | "tailor"
  | "tighten"
  | "leave out"
  | "download"
  | null;

export type MainActionState = {
  status: ApplicationStatus;
  archived: boolean;
  /** An agent's changes wait for the person. */
  reviewing: boolean;
  /** There is something to print. */
  prints: boolean;
  /** Nothing prints because everything is left out. */
  allLeftOut: boolean;
  /** Something was chosen for this job. */
  tailored: boolean;
  /** It runs over its page target. */
  over: boolean;
  /** Tightening would make it fit. */
  canTighten: boolean;
};

/**
 * The next thing to do with an application, which is its one main button. Null when there is none:
 * it is over, or put away.
 */
export const mainAction = (state: MainActionState): MainAction => {
  if (state.reviewing) return "review";
  if (state.archived || state.status === "closed") return null;
  if (state.status !== "drafting") return state.prints ? "download" : null;
  if (!state.prints) return state.allLeftOut ? "tailor" : "go to profile";
  if (state.over) return state.canTighten ? "tighten" : "leave out";
  return state.tailored ? "download" : "tailor";
};
