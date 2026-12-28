import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

import { arrive } from "../../lib/motion";
import { Bar } from "../Bar";
import { Button } from "../Button";
import { Icon } from "../Icon";

/** Moving a whole section up or down the page. */
export type SectionMoves = { up?: () => void; down?: () => void; label: string };

type SectionPaneProps = {
  title: string;
  moves?: SectionMoves;
  /** The section's own buttons, such as "Add role". */
  actions?: JSX.Element;
  /** What comes and goes over the section. The section stays where it is on the screen. */
  above?: JSX.Element;
  children?: JSX.Element;
  ref?: (element: HTMLDivElement) => void;
};

/** The middle pane of the section editor: a bar with the section's name, then the section. */
export function SectionPane(props: SectionPaneProps) {
  return (
    <>
      <Bar title={props.title} id="pane-title">
        <Show when={props.moves}>
          {(moves) => (
            <div class="section-moves" role="group" aria-label="Section order">
              <Button
                size="small"
                icon
                disabled={!moves().up}
                aria-label={`Move ${moves().label} up the page`}
                title="Move up the page"
                onClick={() => moves().up?.()}
              >
                <Icon name="arrow-up" />
              </Button>
              <Button
                size="small"
                icon
                disabled={!moves().down}
                aria-label={`Move ${moves().label} down the page`}
                title="Move down the page"
                onClick={() => moves().down?.()}
              >
                <Icon name="arrow-down" />
              </Button>
            </div>
          )}
        </Show>
        {props.actions}
      </Bar>
      {props.above}
      <div
        ref={(element) => {
          arrive(element);
          props.ref?.(element);
        }}
        class="pane-body"
        data-still=""
      >
        {props.children}
      </div>
    </>
  );
}
