import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

import { arrive } from "../lib/motion";
import { Bar } from "./Bar";

/** A page with nothing but a message: what happened, a line about it, and the way on. */
export function Notice(props: { title: string; text?: string; action?: JSX.Element }) {
  return (
    <>
      <Bar title={props.title} level={1} />
      <div ref={arrive} class="pane-body notice">
        <Show when={props.text}>
          <p class="notice__text">{props.text}</p>
        </Show>
        {props.action}
      </div>
    </>
  );
}
