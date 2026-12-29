/** Which search is under way: a newer one ends it. */
let latest = 0;
/** How many frames a form gets to appear: about a second. */
const FRAMES = 60;

/** The place in the form for what was clicked on the page. */
type Place = {
  focus: HTMLElement;
  /** What to bring to the top of the pane, or to its middle. The form's start without it. */
  show?: HTMLElement;
  middle?: boolean;
  /** What to do once it is there. */
  act?: () => void;
};

/** Brings a place in the form into view and into focus, once `find` gives it. */
export function goTo(find: () => Place | null) {
  const run = ++latest;
  let left = FRAMES;
  const look = () => {
    if (run !== latest) return;
    const found = find();
    if (!found) {
      if (left-- > 0) requestAnimationFrame(look);
      return;
    }
    // On a phone the sections are a strip, which follows too.
    document
      .querySelector(".section-editor__nav [aria-current='true']")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const { focus, show, middle, act } = found;
    focus.focus({ preventScroll: true });
    if (show) show.scrollIntoView({ block: middle ? "center" : "start" });
    else {
      document.querySelector(".pane--main")?.scrollTo(0, 0);
      window.scrollTo(0, 0);
    }
    act?.();
  };
  requestAnimationFrame(look);
}
