import type { Day } from "@tailory/core";
import { createSignal, onSettled, untrack } from "solid-js";

import { today } from "./applications";

const CHECK_MS = 30_000;

/**
 * The day it is where the person is, also once midnight has passed on an open page. The server
 * draws the page with its own day, `drawn`, which can be another; the browser starts from that one
 * too, or it would leave the words the server wrote as they are.
 */
export const createToday = (drawn: () => Day) => {
  const [day, setDay] = createSignal(untrack(drawn));
  onSettled(() => {
    const read = () => setDay(today());
    read();
    const timer = setInterval(read, CHECK_MS);
    // A timer sleeps with the computer.
    document.addEventListener("visibilitychange", read);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  });
  return day;
};
