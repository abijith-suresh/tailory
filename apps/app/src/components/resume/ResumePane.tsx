import type { JSX } from "@solidjs/web";

import { Bar } from "../Bar";
import { PreviewClose, useSectionEditor } from "../editor/SectionEditor";
import { Resume, type ResumeProps } from "./Resume";

/** The resume in the section editor's right pane: a bar, and the pages scrolling under it. */
export function ResumePane(
  props: Omit<ResumeProps, "scroller" | "picks" | "covered"> & {
    /** In the bar: "2 pages", or Tailor's fit controls. */
    bar?: JSX.Element;
    /** What stays over the pages while they scroll under it: the review bar. */
    over?: JSX.Element;
  }
) {
  const editor = useSectionEditor();
  let scroller: HTMLDivElement | undefined;
  let over: HTMLDivElement | undefined;
  return (
    <div class="preview">
      <Bar start={props.bar}>
        <PreviewClose />
      </Bar>
      <div
        class="preview__scroll"
        ref={(element) => {
          scroller = element;
        }}
      >
        <div
          class="over-resume"
          ref={(element) => {
            over = element;
          }}
        >
          {props.over}
        </div>
        <Resume
          drawing={props.drawing}
          label={props.label}
          emptyText={props.emptyText}
          nothing={props.nothing}
          cut={props.cut}
          marks={props.marks}
          target={props.target}
          scroller={() => scroller}
          covered={() => over?.offsetHeight ?? 0}
          picks={editor?.picked()}
          onOpen={props.onOpen && ((part) => editor?.toForm(() => props.onOpen?.(part)))}
        />
      </div>
    </div>
  );
}
