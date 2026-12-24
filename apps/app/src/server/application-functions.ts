"use server";

// Server functions for the Application page.

import { getApplicationPage, removeApplication } from "./application-page";
import { asUser } from "./runtime";

/** The page: the printed resume, its fit, the job, and what agents changed. */
export async function getApplicationPageView(id: string) {
  return getApplicationPage(asUser(), String(id));
}

/** Deletes the application. */
export async function deleteApplicationById(id: string) {
  return removeApplication(asUser(), String(id));
}
