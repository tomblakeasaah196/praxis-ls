"use strict";

/**
 * Two copies of one sent email (MAI-35): when two rows are one, and which of
 * them the client got. The whole path is in integration/mail-server-drafts.
 */

const { sameSend, delivered, parseOutlookId } = require("../../src/modules/mail/mail/copies");

const id = (counter, time = "0f3b2a10") => `<${counter}01dc7a11$${time}$2db17e30$@example.org>`;
const file = (name, sum = `sum of ${name}`, inline = false) => ({ name, sum, inline });
const row = (over = {}) => ({
  email_connection_id: "box", direction: "OUT", folder: "SENT", sent_via: "EXTERNAL",
  received_at: "2026-12-21T08:30:15Z", subject: "Your quotation", to_address: ["client@example.com"], cc_address: [],
  message_id_header: id("0000"), in_reply_to: null, references_header: [], body_text: "Please find it attached.", files: [file("quotation.pdf")], ...over,
});
const other = (over = {}) => row({ message_id_header: id("0005", "1104ed90"), ...over });

describe("two rows that are one email", () => {
  test("agree on everything, however each program lays out the text", () => {
    expect(sameSend(row(), other({ body_text: "PLEASE find it\r\n attached", to_address: ["Client@Example.com"] }))).toEqual({ same: true, why: "same text" });
  });

  test.each([
    ["another mailbox", { email_connection_id: "box 2" }],
    ["not in Sent", { folder: "ARCHIVE" }],
    ["sent from Praxis", { sent_via: "PRAXIS" }],
    ["the same id", { message_id_header: id("0000") }],
    ["another second", { received_at: "2026-12-21T08:30:16Z" }],
    ["another subject", { subject: "Your quotation 2" }],
    ["somebody else in To", { to_address: ["client@example.com", "other@example.com"] }],
    ["somebody else in Cc", { cc_address: ["other@example.com"] }],
    ["an answer to another email", { in_reply_to: "<asked@example.com>" }],
    ["other References", { references_header: ["<asked@example.com>"] }],
    ["another file", { files: [file("invoice.pdf")] }],
    ["the same file name, other bytes", { files: [file("quotation.pdf", "other")] }],
    ["one more picture attached", { files: [file("quotation.pdf"), file("image001.png")] }],
    ["the same start of a longer text", { html_text: "Please find it attached. And one more thing." }],
    ["one figure of the text", { body_text: "Please find it attached 1." }],
    ["no text beside a text", { body_text: "" }],
  ])("%s: two emails", (_what, over) => {
    expect(sameSend(row(), other(over)).same).toBe(false);
  });

  test("a fingerprint nobody kept is not held against them, and neither is a picture in the text", () => {
    expect(sameSend(row(), other({ files: [file("quotation.pdf", null)] })).same).toBe(true);
    expect(sameSend(row(), other({ files: [file("quotation.pdf"), file("logo.png", "x", true)] })).same).toBe(true);
  });

  test("files not looked at yet are no answer", () => {
    expect(sameSend(row(), other({ files: null }))).toEqual({ same: true, why: "not compared" });
    expect(sameSend(row(), other({ files: null, body_text: "Another text" })).same).toBe(false);
  });

  test("with no text, every file and picture must be the same, whenever Outlook made the ids", () => {
    const scans = (last = "sum of b.png") => ({ body_text: null, files: [file("a.pdf"), file("b.png", last, true)] });
    const hoursLater = { message_id_header: "<000501dc7a8d$8b6f3a10$330ec8b0$@example.org>" };
    expect(sameSend(row(scans()), other({ ...scans(), ...hoursLater }))).toEqual({ same: true, why: "same files" });
    expect(sameSend(row(scans()), other(scans("re-made")))).toEqual({ same: false, why: "files" });
    expect(sameSend(row(scans()), other(scans(null)))).toEqual({ same: false, why: "files" });
  });

  test("with no text and no file, only ids that one Outlook made together", () => {
    const empty = { body_text: null, files: [] };
    expect(sameSend(row(empty), other(empty))).toEqual({ same: true, why: "ids made together" });
    expect(sameSend(row(empty), other({ ...empty, message_id_header: id("0005", "67868c00") })).same).toBe(false);
    expect(sameSend(row(empty), other({ ...empty, message_id_header: "<abc@example.org>" })).same).toBe(false);
  });
});

describe("the copy the client got", () => {
  const seen = (over) => new Map(Object.entries(over).map(([k, v]) => [k, { received: 0, answered: 0, ...v }]));
  test("is the one a colleague received or a reply names, whatever the order", () => {
    expect(delivered(row(), other(), seen({ [id("0005", "1104ed90")]: { received: 1 } }))).toEqual({ copy: "b", why: "received" });
    expect(delivered(row(), other(), seen({ [id("0005", "1104ed90")]: { answered: 1 } }))).toEqual({ copy: "b", why: "answered" });
  });

  test("else the one Outlook made first, by its counter, which starts again from 0", () => {
    expect(delivered(row(), other())).toEqual({ copy: "a", why: "made first" });
    expect(delivered(other(), row())).toEqual({ copy: "b", why: "made first" });
    expect(delivered(row({ message_id_header: id("ffff") }), row({ message_id_header: id("0002") }))).toEqual({ copy: "a", why: "made first" });
  });

  test("an id of another shape is not read as one of Outlook's", () => {
    expect(parseOutlookId("<CAF123@mail.example.org>")).toBeNull();
    expect(delivered(row({ message_id_header: "<a@example.org>" }), row({ message_id_header: "<b@example.org>" }))).toEqual({ copy: "a", why: "stored first" });
  });
});
