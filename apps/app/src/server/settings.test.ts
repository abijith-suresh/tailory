import { EMPTY_RESUME } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createApplication,
  type DataContext,
  eraseEverything,
  replaceProfile,
  updateProfile,
} from "./data";
import { answerReview, reviewProfile } from "./review";
import { isEmptyInstall } from "./settings";
import { freshDatabase } from "./testing/database";

describe("isEmptyInstall", () => {
  let ctx: DataContext;

  beforeEach(() => {
    ctx = { db: freshDatabase(), actor: { kind: "user" } };
  });

  const named = (name: string) => {
    const resume = structuredClone(EMPTY_RESUME);
    resume.basics.name = name;
    return resume;
  };

  it("is true for a new install", () => {
    expect(isEmptyInstall(ctx)).toBe(true);
  });

  it("is false once the profile has something in it", () => {
    replaceProfile(ctx, named("Maya Fernandes"));
    expect(isEmptyInstall(ctx)).toBe(false);
  });

  it("is true again when the profile is cleared back to nothing", () => {
    replaceProfile(ctx, named("Maya Fernandes"));
    updateProfile(ctx, () => structuredClone(EMPTY_RESUME), "Cleared");
    expect(isEmptyInstall(ctx)).toBe(true);
  });

  it("is false for a profile an agent emptied, until that is kept", () => {
    replaceProfile(ctx, named("Maya Fernandes"));
    const agent: DataContext = { ...ctx, actor: { kind: "agent", client: "Claude" } };
    updateProfile(agent, () => structuredClone(EMPTY_RESUME));
    expect(isEmptyInstall(ctx)).toBe(false);

    const items = reviewProfile(ctx).map(({ path, version }) => ({ path: [...path], version }));
    answerReview(ctx, "keep", { target: { kind: "profile" }, items });
    expect(isEmptyInstall(ctx)).toBe(true);
  });

  it("is false with an application, even with an empty profile", () => {
    createApplication(ctx, { company: "Northwind", role: "Engineer" });
    expect(isEmptyInstall(ctx)).toBe(false);
  });

  it("is true after erasing everything", () => {
    replaceProfile(ctx, named("Maya Fernandes"));
    createApplication(ctx, { company: "Northwind", role: "Engineer" });
    eraseEverything(ctx.db);
    expect(isEmptyInstall(ctx)).toBe(true);
  });
});
