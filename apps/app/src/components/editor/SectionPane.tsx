import type { JSX } from "@solidjs/web";

import { arrive } from "../../lib/motion";
import { Bar } from "../Bar";

type SectionPaneProps = {
  title: string;
  /** The section's own buttons, such as "Add role". */
  actions?: JSX.Element;
  children?: JSX.Element;
  ref?: (element: HTMLDivElement) => void;
};

/** The middle pane of the section editor: a bar with the section's name, then the section. */
export function SectionPane(props: SectionPaneProps) {
  return (
    <>
      <Bar title={props.title} id="pane-title">
        {props.actions}
      </Bar>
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
