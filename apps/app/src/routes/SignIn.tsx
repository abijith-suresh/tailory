import { Title } from "@solidjs/meta";
import { createMemo, createSignal, Loading, Match, Show, Switch } from "solid-js";

import { Button } from "../components/Button";
import { Field } from "../components/Field";
import { RowsSkeleton } from "../components/Skeleton";
import { authClient, nextPath, redirectOf } from "../lib/auth-client";
import { getSignInMethods } from "../server/functions";

type Outcome = { data: unknown; error: { message?: string } | null };
type Action = "github" | "google" | "sign-in" | "sign-up";

export default function SignIn() {
  const methods = createMemo(() => getSignInMethods());
  const [creating, setCreating] = createSignal(false);
  // Carried from one form to the other, so switching doesn't lose it.
  const [email, setEmail] = createSignal("");
  const [error, setError] = createSignal("");
  const [pending, setPending] = createSignal<Action | null>(null);

  // Signing in from the MCP authorization flow returns that flow's next step.
  const finish = ({ data, error: failure }: Outcome) => {
    if (failure) {
      setError(failure.message ?? "Sign-in failed. Try again.");
      setPending(null);
      return;
    }
    window.location.assign(redirectOf(data) ?? nextPath(window.location.search));
  };

  /** Runs one action at a time: its button shows it's working, the others wait. */
  const run = async (action: Action, call: () => Promise<Outcome>) => {
    if (pending()) return;
    setPending(action);
    setError("");
    finish(await call());
  };

  const social = (provider: "github" | "google") =>
    run(provider, () =>
      authClient.signIn.social({ provider, callbackURL: nextPath(window.location.search) })
    );

  const signIn = (event: SubmitEvent) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    void run("sign-in", () =>
      authClient.signIn.email({
        email: String(form.get("email")),
        password: String(form.get("password")),
      })
    );
  };

  const signUp = (event: SubmitEvent) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    void run("sign-up", () =>
      authClient.signUp.email({
        name: String(form.get("name")).trim(),
        email: String(form.get("email")),
        password: String(form.get("password")),
      })
    );
  };

  const switchTo = (create: boolean) => {
    setCreating(create);
    setError("");
    requestAnimationFrame(() =>
      document.getElementById(create ? "sign-up-name" : "sign-in-email")?.focus()
    );
  };

  const hasSocial = () => methods().github || methods().google;
  const busy = (action: Action) => pending() === action;
  const waiting = (action: Action) => pending() !== null && pending() !== action;

  const emailField = (id: string) => (
    <Field
      id={id}
      label="Email"
      name="email"
      type="email"
      autocomplete="email"
      spellcheck={false}
      autocapitalize="off"
      required
      value={email()}
      onInput={(event) => setEmail(event.currentTarget.value)}
    />
  );

  return (
    <div class="narrow">
      <Title>{creating() ? "Create an account" : "Sign in"} · Tailory</Title>
      <section class="panel stack" aria-labelledby="sign-in-title">
        <h1 class="panel__title" id="sign-in-title">
          {creating() ? "Create a Tailory account" : "Sign in to Tailory"}
        </h1>
        <Loading fallback={<RowsSkeleton />}>
          <Show when={hasSocial()}>
            <div class="stack">
              <Show when={methods().github}>
                <Button
                  block
                  busy={busy("github")}
                  disabled={waiting("github")}
                  onClick={() => void social("github")}
                >
                  Continue with GitHub
                </Button>
              </Show>
              <Show when={methods().google}>
                <Button
                  block
                  busy={busy("google")}
                  disabled={waiting("google")}
                  onClick={() => void social("google")}
                >
                  Continue with Google
                </Button>
              </Show>
            </div>
          </Show>
          <Show when={hasSocial() && methods().emailPassword}>
            <p class="divider">or</p>
          </Show>
          <Show when={methods().emailPassword}>
            <Switch>
              <Match when={!creating()}>
                <form class="stack" aria-label="Sign in" onSubmit={signIn}>
                  {emailField("sign-in-email")}
                  <Field
                    id="sign-in-password"
                    label="Password"
                    name="password"
                    type="password"
                    autocomplete="current-password"
                    required
                  />
                  <div class="panel__actions">
                    <Button
                      type="submit"
                      variant="primary"
                      busy={busy("sign-in")}
                      disabled={waiting("sign-in")}
                    >
                      Sign in
                    </Button>
                  </div>
                </form>
                <p class="panel__text">
                  New here?{" "}
                  <button type="button" class="link" onClick={() => switchTo(true)}>
                    Create an account
                  </button>
                </p>
              </Match>
              <Match when={creating()}>
                <form class="stack" aria-label="Create an account" onSubmit={signUp}>
                  <Field id="sign-up-name" label="Name" name="name" autocomplete="name" required />
                  {emailField("sign-up-email")}
                  <Field
                    id="sign-up-password"
                    label="Password, at least 12 characters"
                    name="password"
                    type="password"
                    autocomplete="new-password"
                    minlength={12}
                    required
                  />
                  <div class="panel__actions">
                    <Button
                      type="submit"
                      variant="primary"
                      busy={busy("sign-up")}
                      disabled={waiting("sign-up")}
                    >
                      Create account
                    </Button>
                  </div>
                </form>
                <p class="panel__text">
                  Have an account?{" "}
                  <button type="button" class="link" onClick={() => switchTo(false)}>
                    Sign in instead
                  </button>
                </p>
              </Match>
            </Switch>
          </Show>
        </Loading>
        <p class="form-error" role="alert">
          {error()}
        </p>
      </section>
    </div>
  );
}
