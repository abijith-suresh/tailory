import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";

import { timeAgo } from "../../lib/applications";
import { describeReview, latestOf, reviewers, sentence } from "../../lib/review";
import type { ReviewItem } from "../../server/review";
import { Button } from "../Button";
import type { Review } from "./create-review";
import { markKeys } from "./mark-focus";

/**
 * Who changed what here since the person last looked, with Undo all and Keep all. Under it, a chip
 * for each change the page has no mark for.
 */
export function ReviewBar<Item extends ReviewItem>(props: {
  review: Review<Item>;
  /** The changes that get a chip. */
  chips: readonly Item[];
  /** More buttons, before Undo all. */
  children?: JSX.Element;
}) {
  const items = () => props.review.items();
  const opened = () => props.review.open()?.items[0]?.key;
  return (
    <>
      <Show when={items().length > 0}>
        <div class="stage-bar" role="group" aria-label="Changes to review">
          <span class="stage-bar__text">
            <span class="stage-bar__swatch" aria-hidden="true" />
            <span>
              <b>{reviewers(items())}</b> {describeReview(items())}
              {" · "}
              <time datetime={latestOf(items())}>{timeAgo(latestOf(items()))}</time>
            </span>
          </span>
          {props.children}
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
      </Show>
      <Show when={props.chips.length > 0}>
        <ul class="stage-missing" aria-label="Changes to review, one by one">
          <For each={props.chips} keyed={(item) => item.key}>
            {(item) => (
              <li>
                <button
                  type="button"
                  class="stage-missing__item"
                  data-mark={markKeys([item()])}
                  aria-haspopup="dialog"
                  aria-expanded={opened() === item().key ? "true" : "false"}
                  onClick={(event) =>
                    props.review.toggle({
                      items: [item()],
                      anchor: event.currentTarget,
                      marked: false,
                    })
                  }
                >
                  {sentence(item().label)}
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </>
  );
}
