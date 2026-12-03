"use strict";

/**
 * @praxis/shared systemEmail: the one answer the API and the System Email form
 * give to "is this an address", "which address does this From carry" and "does
 * it match the sign-in".
 */
const { systemEmail } = require("../../packages/shared");
const { z } = require("zod");

const { isEmailAddress, addressOf, fromMatchesUser, formatFrom, senderFields } = systemEmail;

test("isEmailAddress takes a plain address and nothing else", () => {
  expect(isEmailAddress("support@example.com")).toBe(true);
  expect(isEmailAddress(" support@example.com ")).toBe(true);
  for (const v of ["apikey", "", null, undefined, "a@b", "a b@example.com", '"X" <a@example.com>', "a@@example.com"]) {
    expect(isEmailAddress(v)).toBe(false);
  }
  expect(isEmailAddress(`${"a".repeat(250)}@example.com`)).toBe(false);
});

test("addressOf reads bare and display forms, lower-cased", () => {
  expect(addressOf("Billing@Example.com")).toBe("billing@example.com");
  expect(addressOf('"Example" <Billing@Example.com>')).toBe("billing@example.com");
  expect(addressOf("Example <billing@example.com>")).toBe("billing@example.com");
  expect(addressOf("apikey")).toBeNull();
  expect(addressOf(null)).toBeNull();
});

test("fromMatchesUser: true, false, or null when nothing can be said", () => {
  expect(fromMatchesUser("Support@Example.com", "support@example.com")).toBe(true);
  expect(fromMatchesUser('"Support" <support@example.com>', "support@example.com")).toBe(true);
  expect(fromMatchesUser("billing@example.com", "support@example.com")).toBe(false);
  expect(fromMatchesUser("billing@example.com", "apikey")).toBeNull();
  expect(fromMatchesUser("", "support@example.com")).toBeNull();
});

test("formatFrom adds a display name safely and leaves a display form alone", () => {
  expect(formatFrom("a@example.com", "Example")).toBe('"Example" <a@example.com>');
  expect(formatFrom("a@example.com", "")).toBe("a@example.com");
  expect(formatFrom("a@example.com", 'Bad"\r\nBcc: x@evil.example')).toBe('"Bad Bcc: x@evil.example" <a@example.com>');
  expect(formatFrom('"Kept" <a@example.com>', "Other")).toBe('"Kept" <a@example.com>');
  expect(formatFrom("", "Example")).toBeNull();
});

test("viaDisplayName: the organisation's name, cleaned and capped, then 'via Praxis LS'", () => {
  expect(systemEmail.viaDisplayName("SmartLS")).toBe("SmartLS via Praxis LS");
  expect(systemEmail.viaDisplayName("  ")).toBeNull();
  expect(systemEmail.viaDisplayName(null)).toBeNull();
  expect(systemEmail.viaDisplayName("A".repeat(100))).toBe(`${"A".repeat(60)} via Praxis LS`);
  // Capped by character, so an emoji at the cut is never split in half.
  expect(systemEmail.viaDisplayName("é".repeat(59) + "😀😀")).toBe(`${"é".repeat(59)}😀 via Praxis LS`);
});

test("cleanDisplayName removes what could break the header and collapses space", () => {
  expect(systemEmail.cleanDisplayName('a"b\\c<d>e\tf\u0000g')).toBe("a b c d e f g");
  expect(systemEmail.cleanDisplayName("x".repeat(200)).length).toBe(systemEmail.MAX_NAME);
});

test("senderFields accept an address, a display form, blank and null; refuse anything else", () => {
  const schema = z.object(senderFields).strict();
  expect(schema.safeParse({ from: "a@example.com", from_name: "Example", reply_to: null }).success).toBe(true);
  expect(schema.safeParse({ from: '"Example" <a@example.com>' }).success).toBe(true);
  expect(schema.safeParse({ from: "" }).success).toBe(true);
  expect(schema.safeParse({}).success).toBe(true);
  const bad = schema.safeParse({ from: "apikey" });
  expect(bad.success).toBe(false);
  expect(bad.error.issues[0].message).toBe(systemEmail.ADDRESS_MESSAGE);
  expect(schema.safeParse({ reply_to: "not an address" }).success).toBe(false);
  expect(schema.safeParse({ from_name: "x".repeat(121) }).success).toBe(false);
});

test("fromRequired: only an own server whose sign-in is not an address, with no From", () => {
  expect(systemEmail.fromRequired("smtp.example.com", "apikey", "")).toBe(true);
  expect(systemEmail.fromRequired("smtp.example.com", null, null)).toBe(true);
  expect(systemEmail.fromRequired("smtp.example.com", "apikey", "billing@example.com")).toBe(false);
  // A sign-in that is an address sends as itself.
  expect(systemEmail.fromRequired("smtp.example.com", "support@example.com", "")).toBe(false);
  // No server of its own: the Praxis relay sends, "<organisation> via Praxis LS".
  expect(systemEmail.fromRequired("", "apikey", "")).toBe(false);
  expect(systemEmail.fromRequired(null, null, null)).toBe(false);
});
