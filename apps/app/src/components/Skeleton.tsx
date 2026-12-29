import type { JSX } from "@solidjs/web";
import { For, Match, Switch } from "solid-js";

import { Bar } from "./Bar";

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
 * Grey lines inside a page of the resume that is still being drawn. Read out as "Drawing the
 * pages".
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

/** The search under the board's name on a phone. Wider, it is in the bar, where it moves nothing. */
export function SearchSkeleton() {
  return (
    <div class="skeleton skeleton-search" aria-hidden="true">
      <Bone width="100%" height="var(--control-height)" />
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
      <div class="frame frame--aside">
        <div class="pane pane--desk">
          <Bar
            start={
              <div class="skeleton-app__name">
                <Bone width="12rem" height="1.25rem" />
                <Bone width="9rem" class="bone--text" />
              </div>
            }
            below={
              <>
                <Bone width="6.5rem" height="var(--control-height)" />
                <Bone width="5.5rem" height="var(--control-height)" />
                <Bone width="9rem" height="var(--control-height)" />
              </>
            }
          />
          <div class="pane-body">
            <div class="stage">
              <Sheet />
            </div>
          </div>
        </div>
        <div class="pane pane--aside">
          <Bar start={<Bone width="2.5rem" height="1.125rem" />} />
          <div class="pane-body job">
            <For each={range(3)}>
              {() => (
                <div class="skeleton-app__section">
                  <Bone width="35%" class="bone--text" />
                  <Bone width="100%" height="var(--control-height)" />
                </div>
              )}
            </For>
          </div>
        </div>
      </div>
    </Screen>
  );
}

/** Profile and Tailor: sections, the section's fields, and the preview. */
export function EditorSkeleton(props: { title?: string }) {
  return (
    <Screen>
      <div class="section-editor frame frame--resume">
        <div class="pane pane--side">
          {/* Not a heading: the page brings its own. */}
          <Bar
            start={
              props.title ? (
                <span class="skeleton-editor__title">{props.title}</span>
              ) : (
                <Bone class="skeleton-editor__job" width="80%" height="1.25rem" />
              )
            }
          />
          <div class="sidenav">
            <div class="sidenav__list">
              <For each={range(9)}>
                {() => (
                  <span class="sidenav__link">
                    <Bone class="bone--text" width="6rem" />
                  </span>
                )}
              </For>
            </div>
          </div>
        </div>
        <div class="pane pane--main">
          <Bar start={<Bone width="6rem" height="1.125rem" />} />
          <div class="pane-body skeleton-editor__fields">
            <For each={range(4)}>
              {() => (
                <div class="skeleton-editor__field">
                  <Bone width="25%" class="bone--text" />
                  <Bone width="100%" height="var(--control-height)" />
                </div>
              )}
            </For>
          </div>
        </div>
        <div class="section-editor__preview pane pane--desk">
          <Bar start={<Bone width="4rem" class="bone--text" />} />
          <div class="pane-body skeleton-editor__preview">
            <Sheet />
          </div>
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

/**
 * What shows while the first page loads, shaped like it. Going from one page to another, the last
 * one stays until the next can be drawn.
 */
export function PageSkeleton(props: { pathname: string }) {
  return (
    <Switch>
      <Match when={props.pathname === "/"}>
        <Bar title="Applications" level={1} below={<SearchSkeleton />} />
        <BoardSkeleton />
      </Match>
      <Match when={props.pathname === "/profile"}>
        <EditorSkeleton title="Profile" />
      </Match>
      <Match when={props.pathname.endsWith("/tailor")}>
        <EditorSkeleton />
      </Match>
      <Match when={props.pathname.startsWith("/applications/")}>
        <ApplicationSkeleton />
      </Match>
      <Match when={props.pathname.startsWith("/settings")}>
        <Bar title="Settings" level={1} />
        <div class="pane-body settings">
          <RowsSkeleton />
        </div>
      </Match>
    </Switch>
  );
}
