import { expect, it } from "vitest";
import { hasStarred, plainText } from "./note-text";

const p = (text: string, attrs = {}) => ({ type: "paragraph", attrs, content: text ? [{ type: "text", text }] : [] });
const doc = {
  type: "doc",
  content: [
    p("Port visit"),
    p(""),
    p(""),
    { type: "orderedList", content: [{ type: "listItem", content: [p("Gate 4")] }, { type: "listItem", content: [p("Gate 7", { starred: true }), { type: "bulletList", content: [{ type: "listItem", content: [p("closes at 16:00")] }] }] }] },
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "To do" }] },
    { type: "taskList", content: [{ type: "taskItem", attrs: { checked: true }, content: [p("Call Brice")] }, { type: "taskItem", attrs: { checked: false }, content: [p("Pay the port", { starred: true })] }] },
    p(""),
  ],
};

it("reads as it does on the page: numbers, bullets, boxes, and air above a heading", () => {
  expect(plainText(doc)).toBe("Port visit\n\n1. Gate 4\n2. Gate 7\n  • closes at 16:00\n\nTo do\n☑ Call Brice\n☐ Pay the port");
});
it("gives the starred lines alone, with nothing of the rest", () => {
  expect(hasStarred(doc)).toBe(true);
  expect(plainText(doc, { onlyStarred: true })).toBe("2. Gate 7\n☐ Pay the port");
  expect(hasStarred({ type: "doc", content: [p("One")] })).toBe(false);
});

it("says where a sentence was taken from", () => {
  expect(plainText({ type: "doc", content: [p("The sentence", { from: { name: "Customs Code", page: 46 } })] })).toBe("The sentence (Customs Code, page 46)");
});
