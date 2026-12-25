/**
 * A screen drawn in English, then in French: what reads the same in both.
 *
 * `i18n-coverage.test.ts` holds that every phrase handed to `tr` HAS its
 * French. It cannot see a phrase nobody handed to `tr`. This can: a text that
 * is the same in both languages is a phrase left in English. Whatever a person
 * typed in the fixtures carries a digit, so it is known for what it is.
 *
 * As with the rest of the harness, `vi.mock("@/lib/api-client", …)` stays at the
 * top of the test file.
 */
import * as React from "react";
import { act, cleanup } from "@testing-library/react";
import i18n, { useLang } from "@/lib/i18n";
import { renderScreen, type ScreenFixtures } from "./screen-harness";

export type TwoLanguageScreen = {
  ui: React.ReactElement;
  path?: string;
  routes?: ScreenFixtures["routes"];
  /** Resolves once the screen shows its data, or the state it is pressed into. */
  ready: () => Promise<unknown>;
};

const words = (s: string, same: ReadonlySet<string>) =>
  (s.replace(/\S*\d\S*/g, " ").match(/\p{L}{2,}/gu) ?? []).filter((w) => !same.has(w));

/** What a reader reads or hears: the text, and the names and hints of the controls. */
function said(same: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const parent = walk.currentNode.parentElement;
    if (!parent?.closest("style,script")) out.push(walk.currentNode.textContent ?? "");
  }
  for (const el of document.body.querySelectorAll("*")) {
    for (const name of ["aria-label", "aria-roledescription", "aria-description", "placeholder", "title", "alt"]) out.push(el.getAttribute(name) ?? "");
  }
  return [...new Set(out.map((s) => s.trim()))].filter((s) => words(s, same).length > 0);
}

const speak = (language: string) =>
  act(async () => {
    await i18n.changeLanguage(language);
  });

/** The app's root redraws everything below it when the language changes (`app.tsx`). */
function Root({ screen }: { screen: React.ReactElement }) {
  useLang();
  return React.cloneElement(screen);
}

/** The screen in one language; `then` presses the language button while it stays open. */
async function drawn({ ui, routes, path, ready }: TwoLanguageScreen, language: string, same: ReadonlySet<string>, then?: string) {
  await speak(language);
  renderScreen(React.createElement(Root, { screen: ui }), { routes, path });
  await ready();
  if (then) await speak(then);
  const out = said(same);
  cleanup();
  return out;
}

/** The texts of the French screen that read the same in English, and how much was read. */
export async function leftInEnglish(screen: TwoLanguageScreen, same: ReadonlySet<string>) {
  const en = new Set(await drawn(screen, "en", same));
  const fr = await drawn(screen, "fr", same);
  return { read: en.size, left: fr.filter((s) => en.has(s)) };
}

/**
 * The French still read after the reader presses EN with the screen open: a list
 * kept by a `useMemo` that does not depend on `useLang()`. For the screen at
 * rest: a question already asked keeps the language it was asked in.
 */
export async function leftInFrench(screen: TwoLanguageScreen, same: ReadonlySet<string>) {
  const fr = new Set(await drawn(screen, "fr", same));
  return (await drawn(screen, "fr", same, "en")).filter((s) => fr.has(s));
}
