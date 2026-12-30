/**
 * Does this person want the yard filter on a call? Their own switch, else the
 * company's default, which comes with each call. One answer for a call of two
 * and for a group.
 */
import { fetchCallPrefs, saveCallPrefs } from "@/lib/preferences";

/** undefined = not asked yet; null = follows the tenant default. */
let theirs: boolean | null | undefined;
/** The tenant's default for the yard filter, from the call row. Off until a
 *  row says otherwise (audit E5: off until verified on devices). */
let company = false;

/** The effective filter setting: the person's override, else the tenant's. */
export const noiseWanted = (): boolean => theirs ?? company;

/** What a call said about the company's default; a call that says nothing changes nothing. */
export function companyNoiseIs(on: boolean | undefined): void {
  if (on !== undefined) company = on === true;
}

/** Load the per-user override once per tab; a failure follows the tenant. */
export function askNoiseWish(): void {
  if (theirs !== undefined) return;
  fetchCallPrefs()
    .then((p) => {
      theirs = p.noiseSuppression;
    })
    .catch(() => {
      /* @silent:parse — the tenant default is the honest fallback. */
    });
}

/** The switch on the call screen: for this call, and for the next ones. */
export function wishNoise(on: boolean): void {
  askNoiseWish();
  theirs = on;
  void saveCallPrefs({ noiseSuppression: on }).catch(() => {
    /* @silent:storage — the switch took effect for this call either way. */
  });
}
