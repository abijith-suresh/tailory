import { test as base, expect, type Page } from "@playwright/test";

export { expect, type Page };

/**
 * Playwright's test, which also fails when a page throws an error nothing catches or logs one. A
 * test that causes an error takes it out of `pageErrors`.
 */
export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ context }, use) => {
      const errors: string[] = [];
      context.on("weberror", (thrown) => errors.push(String(thrown.error())));
      context.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      await use(errors);
      expect(errors, "errors on the page").toEqual([]);
    },
    { auto: true },
  ],
});
