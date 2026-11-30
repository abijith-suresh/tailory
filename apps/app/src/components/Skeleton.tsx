import type { JSX } from "@solidjs/web";
import { For } from "solid-js";

// Placeholders shaped like the screen that is loading, so the layout doesn't jump when it lands.
// They fade in after a short delay (see skeleton.css): a fast load shows nothing at all.

const range = (count: number) => Array.from({ length: count }, (_, index) => index);

/** One grey block. `width` and `height` take any CSS length. */
export function Bone(props: { width?: string; height?: string; class?: string; round?: boolean }) {
  return (
    <span
      class={["bone", props.class, { "bone--round": props.round }]}
      style={{ width: props.width, height: props.height }}
    />
  );
}

/** The wrapper every skeleton shares: hidden from sight a moment, and read out as "Loading". */
function Screen(props: { class?: string; children: JSX.Element }) {
  return (
    <div class={["skeleton", props.class]} aria-busy="true">
      <span class="visually-hidden" role="status">
        Loading
      </span>
      <div class="skeleton__body" aria-hidden="true">
        {props.children}
      </div>
    </div>
  );
}

/** Lines of text of uneven length, as a paragraph or a list reads. */
function Lines(props: { count: number; widths?: string[] }) {
  const widths = () => props.widths ?? ["92%", "86%", "95%", "70%", "88%", "60%"];
  return (
    <For each={range(props.count)}>
      {(line) => <Bone class="bone--text" width={widths()[line % widths().length]} />}
    </For>
  );
}

/** What a resume page holds, in grey: a name, a contact line and a few sections of lines. */
function PageBones() {
  return (
    <>
      <Bone class="skeleton-sheet__name" width="42%" />
      <Bone class="bone--text" width="64%" />
      <For each={range(3)}>
        {() => (
          <div class="skeleton-sheet__section">
            <Bone class="skeleton-sheet__heading" width="22%" />
            <Lines count={4} />
          </div>
        )}
      </For>
    </>
  );
}

/** A page of a resume, in grey. */
function Sheet() {
  return (
    <div class="skeleton-sheet">
      <PageBones />
    </div>
  );
}

/**
 * Grey lines inside a page that is still being drawn: the Application page's sheets and the
 * editor's preview. Read out as "Drawing the pages".
 */
export function DrawingPage() {
  return (
    <div class="skeleton skeleton-sheet skeleton-sheet--inside" aria-busy="true">
      <span class="visually-hidden" role="status">
        Drawing the pages
      </span>
      <div class="skeleton__body" aria-hidden="true">
        <PageBones />
      </div>
    </div>
  );
}

/** The board: four columns of cards. */
export function BoardSkeleton() {
  return (
    <Screen class="skeleton--board">
      <div class="skeleton-board">
        <For each={[3, 2, 1, 1]}>
          {(cards) => (
            <div class="skeleton-board__column">
              <Bone width="45%" class="bone--text" />
              <For each={range(cards)}>
                {() => (
                  <div class="skeleton-card">
                    <Bone width="60%" class="bone--text" />
                    <Bone width="85%" class="bone--text" />
                    <Bone width="35%" class="bone--text" />
                  </div>
                )}
              </For>
            </div>
          )}
        </For>
      </div>
    </Screen>
  );
}

/** One application: its name and actions, the resume, and the job details beside it. */
export function ApplicationSkeleton() {
  return (
    <Screen>
      <Bone width="6rem" class="bone--text skeleton-app__back" />
      <div class="app-head">
        <div class="skeleton-app__name">
          <Bone width="14rem" height="2rem" />
          <Bone width="10rem" class="bone--text" />
        </div>
        <div class="skeleton-app__actions">
          <Bone width="6.5rem" height="2.25rem" />
          <Bone width="5.5rem" height="2.25rem" />
          <Bone width="9rem" height="2.25rem" />
        </div>
      </div>
      <div class="app-grid">
        <div class="stage">
          <Sheet />
        </div>
        <div class="skeleton-app__job">
          <For each={range(3)}>
            {() => (
              <div class="skeleton-app__section">
                <Bone width="35%" class="bone--text" />
                <Bone width="100%" height="2.5rem" />
              </div>
            )}
          </For>
        </div>
      </div>
    </Screen>
  );
}

/** Profile and Tailor: sections, the section's fields, and the preview. */
export function EditorSkeleton() {
  return (
    <Screen class="skeleton--editor">
      <div class="section-editor">
        <aside class="section-editor__side">
          <div class="section-editor__head">
            <Bone width="45%" height="1.75rem" />
          </div>
          <div class="skeleton-editor__nav">
            <For each={range(9)}>{() => <Bone class="bone--text skeleton-editor__item" />}</For>
          </div>
        </aside>
        <div class="section-editor__main">
          <Bone width="30%" height="1.75rem" />
          <div class="skeleton-editor__fields">
            <For each={range(4)}>
              {() => (
                <div class="skeleton-editor__field">
                  <Bone width="25%" class="bone--text" />
                  <Bone width="100%" height="2.5rem" />
                </div>
              )}
            </For>
          </div>
        </div>
        <div class="section-editor__preview skeleton-editor__preview">
          <Sheet />
        </div>
      </div>
    </Screen>
  );
}

function Rows() {
  return (
    <For each={range(3)}>
      {() => (
        <div class="skeleton-row">
          <Bone width="30%" class="bone--text" />
          <Bone width="70%" class="bone--text" />
        </div>
      )}
    </For>
  );
}

/** A panel inside a page: a few rows. */
export function RowsSkeleton() {
  return (
    <Screen class="skeleton--rows">
      <Rows />
    </Screen>
  );
}

/** Settings: its pages down the side, and rows. */
export function SettingsSkeleton() {
  return (
    <Screen>
      <div class="settings">
        <div class="settings__nav skeleton-settings__nav">
          <Bone width="55%" height="1.75rem" />
          <For each={range(3)}>{() => <Bone width="70%" class="bone--text" />}</For>
        </div>
        <div class="settings__pane skeleton--rows">
          <Bone width="25%" height="1.5rem" />
          <Rows />
        </div>
      </div>
    </Screen>
  );
}
