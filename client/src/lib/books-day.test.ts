/**
 * A document dated in a month the books cannot take: the server refuses it in
 * English, and a French reader met those words on a French screen (E2E-92).
 */
import { afterEach, describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { setLang } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import type { BooksDay } from "./books-day";

const refused = (books: BooksDay) => new ApiError("PERIOD_NOT_OPEN", "The server's own words.", 422, { books } as never);

afterEach(() => setLang("en"));

describe("a day the books cannot take", () => {
  it.each([
    [{ day: "2026-12-24", reason: "NO_MONTH", first_open: "2027-01-01" }, "The books have no month for 24/12/2026. The first open month starts on 01/01/2027.", "24/12/2026"],
    [{ day: "2027-01-15", reason: "CLOSED", first_open: "2027-02-01" }, "The month of 15/01/2027 is closed in the books. The next open month starts on 01/02/2027.", "01/02/2027"],
    [{ day: "2027-01-15", reason: "CLOSED", first_open: null }, "The month of 15/01/2027 is closed in the books.", "15/01/2027"],
    [{ day: "2027-01-15", reason: "NO_BOOKS" }, "The books have no month for 15/01/2027: this company's accounting months are not set up yet.", "15/01/2027"],
  ] as [BooksDay, string, string][])("says why, and what can be used instead, in the reader's language", (books, english, day) => {
    expect(errMsg(refused(books))).toBe(english);
    setLang("fr");
    const french = errMsg(refused(books));
    expect(french).toContain(day);
    expect(french).toMatch(/comptabilité|mois/);
    expect(french).not.toMatch(/books|month/);
  });

  it("leaves any other refusal as it was", () => {
    expect(errMsg(new ApiError("LOCKED", "The server's own words.", 422, { lines: [] } as never))).not.toMatch(/month/);
  });
});
