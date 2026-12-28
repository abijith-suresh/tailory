import { createSignal, For, onSettled } from "solid-js";

import { Button } from "./Button";
import { Icon } from "./Icon";

type CopyableProps = {
  text: string;
  /** What it is, for the button's name: "data folder". */
  name: string;
};

/** The parts of a path or command, so a long one breaks after a slash. */
const parts = (text: string) => text.split(/(?<=[/\\])/);

/**
 * Text to copy, in a box with its button. The button says "Copied" for a moment at the same width,
 * and screen readers hear it. Where the clipboard is refused, the text is selected and the box says
 * so, so it can be copied by hand.
 */
export function Copyable(props: CopyableProps) {
  const [state, setState] = createSignal<"idle" | "copied" | "failed">("idle");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let code: HTMLElement | undefined;
  onSettled(() => () => clearTimeout(timer));

  const copy = async () => {
    clearTimeout(timer);
    try {
      await navigator.clipboard.writeText(props.text);
    } catch {
      if (code) window.getSelection()?.selectAllChildren(code);
      setState("failed");
      return;
    }
    setState("copied");
    timer = setTimeout(() => setState("idle"), 2000);
  };

  return (
    <div class="copyable">
      <code
        ref={(element) => {
          code = element;
        }}
        class="copyable__text"
        translate="no"
      >
        <For each={parts(props.text)}>
          {(part) => (
            <>
              {part}
              <wbr />
            </>
          )}
        </For>
      </code>
      <Button size="small" aria-label={`Copy ${props.name}`} onClick={() => void copy()}>
        <Icon name={state() === "copied" ? "check" : "copy"} />
        {/* Both words hold the width; only one shows. */}
        <span class="copyable__words" data-copied={state() === "copied" ? "" : undefined}>
          <span>Copy</span>
          <span>Copied</span>
        </span>
      </Button>
      <p class="copyable__failed" role="alert">
        {state() === "failed" ? "Couldn’t copy. The text is selected, so copy it from there." : ""}
      </p>
      <span class="visually-hidden" role="status">
        {state() === "copied" ? "Copied" : ""}
      </span>
    </div>
  );
}
