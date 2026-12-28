// Where the person was on an application's page, for when they come back to it: with the browser's
// Back and Forward, or from its Tailor or Profile. Opened from anywhere else it starts at the top.

type Place = {
  /** How far the page and the job beside the resume were scrolled. */
  page: number;
  job: number;
  /** How tall the resume was, to hold its room until it is drawn again. */
  resume: number;
  /** The whole job description showed. */
  jobOpen: boolean;
  marksHidden: boolean;
};

/** By application. This page's own: the server never leaves one. */
const places = new Map<string, Place>();

let from = "";
let travelled = false;

/** Notes the page being left, and whether Back or Forward does it. */
export const leaves = (pathname: string, byHistory: boolean) => {
  from = pathname;
  travelled = byHistory;
};

export const keepPlace = (id: string, place: Place) => {
  places.set(id, place);
};

/** The place to put the person back in. Null when they start at the top. */
export const placeFor = (id: string): Place | null => {
  const back = travelled || from === `/applications/${id}/tailor` || from === "/profile";
  return (back && places.get(id)) || null;
};
