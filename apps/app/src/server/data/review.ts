import { createHash } from "node:crypto";

import {
  carry,
  diff,
  type Edit,
  EXISTS,
  overlaps,
  type Path,
  sameJson,
  type Tree,
  takeBack,
} from "../../lib/edits";
import { type Db, transaction } from "../db";
import { type DataContext, DataError, notFound } from "./context";
import { type ChangeTarget, lastWriterIn, readChange, type Source } from "./log";
import {
  distinct,
  isClosed,
  latestMade,
  type Pending,
  readVersion,
  type Version,
  withoutStrayStep,
  writeVersion,
} from "./store";

/** An edit an agent made that the person hasn't kept or undone. */
export type WaitingEdit = Edit & {
  /** Changes when the edit does, so a review can tell what the page showed from what is there. */
  version: string;
  /** The names of the agents that made it what it is, oldest first. Null for one without a name. */
  agents: (string | null)[];
  /** When the latest of them did. */
  at: string;
};

const versionOf = ({ before, after }: Edit) =>
  createHash("sha256")
    .update(JSON.stringify([before, after]))
    .digest("base64url")
    .slice(0, 16);

const STANDING: Path = ["standing"];
const NEXT_STEP: Path = ["nextStep"];

/**
 * What waits. A closed application has no next step, so a change that closes one or opens it again
 * has the step with it: `nextStep`, beside the rest of where it stood and stands.
 */
const waitingIn = ({ current, pending }: Version): Edit[] => {
  if (!pending) return [];
  const { accepted } = pending;
  const edits = diff(accepted, current);
  const at = (path: Path) => edits.find((edit) => sameJson(edit.path, path));
  const [standing, step] = [at(STANDING), at(NEXT_STEP)];
  if (!standing || !step || isClosed(accepted) === isClosed(current)) return edits;
  const both = {
    path: STANDING,
    before: { ...(standing.before as Tree), nextStep: step.before },
    after: { ...(standing.after as Tree), nextStep: step.after },
  };
  return edits.flatMap((edit) => (edit === step ? [] : edit === standing ? both : edit));
};

/** The places in the document that an edit is about. */
const pathsOf = ({ path, after }: Edit): Path[] =>
  sameJson(path, STANDING) && "nextStep" in (after as Tree) ? [path, NEXT_STEP] : [path];

/**
 * What agents changed in `target` that waits for the person. Two agents' edits to one field are
 * one edit, from what the person last accepted to what it is now.
 */
export const listWaiting = (db: Db, target: ChangeTarget): WaitingEdit[] => {
  const version = readVersion(db, target);
  return version ? waitingEdits(version) : [];
};

/** The same for a version from anywhere, such as an export. */
export const waitingEdits = (version: Version): WaitingEdit[] =>
  waitingIn(version).map((edit) => {
    const made = (version.pending?.made ?? []).filter(({ path }) =>
      pathsOf(edit).some((part) => overlaps(path, part))
    );
    return {
      ...edit,
      version: versionOf(edit),
      agents: [...new Set(made.map(({ client }) => client))],
      at:
        made
          .map(({ at }) => at)
          .sort()
          .at(-1) ?? "",
    };
  });

/** An edit as the page showed it. */
export type ShownEdit = Pick<WaitingEdit, "path" | "version">;

export type Reviewed = {
  /** The logged change, which `undoChange` takes back. Null when nothing was left to review. */
  changeId: string | null;
  /**
   * How many of the shown edits had changed again and still wait, so they were left alone. Where
   * undoing would have taken away the application, how many edits wait that nobody had seen.
   */
  changedSince: number;
  /** Undoing took away the application itself, which an agent had added. */
  removed: boolean;
  /** Where the person had written over what this answers; their words stay. */
  yours: Path[];
};

const review = (
  ctx: DataContext,
  target: ChangeTarget,
  shown: readonly ShownEdit[],
  verdict: "keep" | "undo",
  seen: readonly ShownEdit[] = shown
): Reviewed =>
  transaction(ctx.db, () => {
    const before = readVersion(ctx.db, target);
    if (!before) throw notFound("Application");
    const { current, pending } = before;
    const waiting = waitingIn(before);
    const isIn = (items: readonly ShownEdit[]) => (edit: Edit) =>
      items.some((item) => sameJson(item.path, edit.path) && item.version === versionOf(edit));
    const found = waiting.filter(isIn(shown));
    const left = waiting.filter((edit) => !found.includes(edit));
    const result = {
      changedSince: shown.filter(({ path }) => left.some((edit) => overlaps(edit.path, path)))
        .length,
      yours: (pending?.own ?? []).filter(
        (mine) => left.length === 0 || shown.some(({ path }) => overlaps(path, mine))
      ),
    };
    if (!pending || found.length === 0) return { changeId: null, removed: false, ...result };

    const paths = found.flatMap(pathsOf);
    const removed = verdict === "undo" && paths.some((path) => sameJson(path, EXISTS));
    // Everything in the application would go with it, so only when all of it was on the page.
    const unseen = removed ? waiting.length - waiting.filter(isIn(seen)).length : 0;
    if (unseen > 0) return { changeId: null, removed: false, ...result, changedSince: unseen };
    const after =
      verdict === "keep"
        ? { current, pending: { ...pending, accepted: carry(paths, current, pending.accepted) } }
        : { current: carry(paths, pending.accepted, current), pending };
    const count = `${found.length} agent ${found.length === 1 ? "change" : "changes"}`;
    const summary = `${verdict === "keep" ? "Kept" : "Undid"} ${count}`;
    const changeId = writeVersion(ctx, target, before, removed ? null : after, summary);
    return { changeId, removed, ...result };
  });

/** Keeps the agents' edits the page showed. One that has changed since goes on waiting. */
export const keepEdits = (ctx: DataContext, target: ChangeTarget, shown: readonly ShownEdit[]) =>
  review(ctx, target, shown, "keep");

/**
 * Puts back what the person had accepted before `shown`, the agents' edits this answers. An
 * application goes only when the page showed all that waits in it: `seen`, where that is more.
 */
export const undoEdits = (
  ctx: DataContext,
  target: ChangeTarget,
  shown: readonly ShownEdit[],
  seen?: readonly ShownEdit[]
) => review(ctx, target, shown, "undo", seen);

const acceptedIn = ({ current, pending }: Version) => pending?.accepted ?? current;

/**
 * Takes back any logged change, a review or another undo included, as a change of its own. What
 * changed again since stays; `conflict` when that is all of it.
 */
export const undoChange = (ctx: DataContext, id: string): ChangeTarget =>
  transaction(ctx.db, () => {
    const change = readChange(ctx.db, id, (target) => readVersion(ctx.db, target));
    if (!change) throw new DataError("not_found", "It’s too late to undo that");
    const { target, before: was, after: became } = change;
    const now = readVersion(ctx.db, target);
    const conflict = () => new DataError("conflict", "It was changed again since");
    const summary = `Undid: ${change.summary}`;

    if (!was || !became) {
      // It created or deleted the application, so there are no fields to go by.
      if (!sameJson(now?.current, became?.current)) throw conflict();
      writeVersion(ctx, target, now, was, summary);
      return target;
    }
    if (!now) throw notFound("Application");
    const current = withoutStrayStep(takeBack(was.current, became.current, now.current));
    const accepted = withoutStrayStep(
      takeBack(acceptedIn(was), acceptedIn(became), acceptedIn(now))
    );
    if (sameJson({ current, accepted }, { current: now.current, accepted: acceptedIn(now) })) {
      throw conflict();
    }
    const both = [was, now].flatMap(({ pending }) => pending ?? []);
    const pending: Pending = {
      accepted,
      made: latestMade(both.flatMap(({ made }) => made)),
      own: distinct(both.flatMap(({ own }) => own)),
    };
    writeVersion(ctx, target, now, { current, pending }, summary);
    return target;
  });

/** Who last wrote what is at any of `sources`, if the change log still says. */
export const lastWriter = ({ db }: Pick<DataContext, "db">, sources: readonly Source[]) =>
  lastWriterIn(db, sources, (target) => readVersion(db, target));
