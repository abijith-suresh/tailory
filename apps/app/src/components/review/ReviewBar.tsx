import type { JSX } from "@solidjs/web";
import { createMemo, For, Show } from "solid-js";

import { timeAgo } from "../../lib/applications";
import { describeReview, latestOf, plural, reviewers, sentence } from "../../lib/review";
import type { ReviewItem } from "../../server/review";
import { Button } from "../Button";
import type { Review } from "./create-review";
import { markKeys } from "./mark-focus";

/**
 * Who changed what here since the person last looked, with Undo all and Keep all. In it, a chip for
 * each change the page has no mark for, or one for all those in the same profile entry.
 */
export function ReviewBar<Item extends ReviewItem>(props: {
  review: Review<Item>;
  /** The changes that get a chip. */
  chips: readonly Item[];
  /** What else the bar says, after what changed. */
  children?: JSX.Element;
}) {
  const items = () => props.review.items();
  const opened = () => props.review.open()?.items[0]?.key;
  /** What the text says: not what an application's chips say already, only how much is on the page. */
  const told = () =>
    items().filter((item) => item.section || item.group || !props.chips.includes(item));
  const groups = createMemo(() =>
    [...Map.groupBy(props.chips, (item) => item.entry?.id ?? item.key)].map(([key, items]) => ({
      key,
      items,
      first: items[0] as Item,
    }))
  );
  return (
    <Show when={items().length > 0}>
      <div class="stage-bar" role="group" aria-label="Changes to review">
        <p class="stage-bar__text">
          <b>{reviewers(items())}</b> {describeReview(told())}
          {" · "}
          <time datetime={latestOf(items())}>{timeAgo(latestOf(items()))}</time>
          {props.children}
        </p>
        <div class="stage-bar__answers">
          <Button
            size="small"
            disabled={props.review.busy()}
            onClick={() => void props.review.undoAll()}
          >
            Undo all
          </Button>
          <Button
            size="small"
            variant="primary"
            disabled={props.review.busy()}
            onClick={() => void props.review.keepAll()}
          >
            Keep all
          </Button>
        </div>
        <Show when={props.chips.length > 0}>
          <ul class="stage-missing" aria-label="Changes to review, one by one">
            <For each={groups()} keyed={(group) => group.key}>
              {(group) => (
                <li>
                  <button
                    type="button"
                    class="stage-missing__item"
                    data-mark={markKeys(group().items)}
                    aria-haspopup="dialog"
                    aria-expanded={opened() === group().first.key ? "true" : "false"}
                    onClick={(event) =>
                      props.review.toggle({
                        items: group().items,
                        anchor: event.currentTarget,
                        marked: false,
                      })
                    }
                  >
                    <Show
                      when={group().items.length > 1 && group().first.entry}
                      fallback={<span>{sentence(group().first.label)}</span>}
                    >
                      {(entry) => (
                        <>
                          <span>{entry().name}</span>
                          <b>{plural(group().items.length, "change")}</b>
                        </>
                      )}
                    </Show>
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>
    </Show>
  );
}
