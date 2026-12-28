// What every drag needs: the pointer followed until it is let go.

type Follow = {
  move: (event: PointerEvent) => void;
  drop: () => void;
  cancel: () => void;
};

/** A drag ends in a click on what was pressed. This takes that click, and only it. */
export function swallowClick() {
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, { capture: true }));
}

/** The same for a drag called off with the button still down, once it is let go. */
function swallowRelease() {
  const done = () => {
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointerdown", done, true);
  };
  const up = () => {
    done();
    swallowClick();
  };
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointerdown", done, true);
}

/**
 * Follows the pointer that is down until it is let go. Escape, Back, a window that loses focus and
 * a pointer the browser takes away all call it off. Returns what stops the following. With
 * `pointerId`, another finger doesn't count.
 */
export function followPointer(on: Follow, pointerId?: number): () => void {
  const mine = (event: PointerEvent) => pointerId === undefined || event.pointerId === pointerId;
  const move = (event: PointerEvent) => {
    if (mine(event)) on.move(event);
  };
  const up = (event: PointerEvent) => {
    if (mine(event)) on.drop();
  };
  const lost = (event: PointerEvent) => {
    if (mine(event)) on.cancel();
  };
  const callOff = () => {
    swallowRelease();
    on.cancel();
  };
  const key = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    callOff();
  };
  // A finger that drags doesn't scroll as well.
  const hold = (event: TouchEvent) => event.preventDefault();

  window.addEventListener("pointermove", move, { passive: false });
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", lost);
  window.addEventListener("touchmove", hold, { passive: false });
  window.addEventListener("keydown", key, true);
  window.addEventListener("blur", callOff);
  window.addEventListener("popstate", callOff);
  return () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", lost);
    window.removeEventListener("touchmove", hold);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("blur", callOff);
    window.removeEventListener("popstate", callOff);
  };
}
