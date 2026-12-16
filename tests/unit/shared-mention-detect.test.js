"use strict";

/**
 * The @mention rule both sides share (packages/shared/rules/mention-detect.js).
 *
 * The server notifies by it and the bubble draws chips by it, so what it
 * REFUSES matters as much as what it finds: an email address or a link read as
 * a mention notifies somebody about a message that never named them.
 */

const { mentionDetect } = require("@praxis/shared");

const { findMentions, mentionTargets, activeQuery } = mentionDetect;

const people = [
  { user_id: "u-tim", name: "Timothee Massomba" },
  { user_id: "u-anne", name: "Anne" },
  { user_id: "u-am", name: "Anne Marie" },
  { user_id: "u-yh", name: "YANKAM HAPPY LINE AUDREY" },
  { user_id: "u-allan", name: "Allan" },
];

describe("findMentions", () => {
  it("finds a full name, with spaces, case-insensitively", () => {
    const [m] = findMentions("Thanks @timothee massomba, all good", people);
    expect(m).toMatchObject({ start: 7, raw: "@timothee massomba", all: false, user_ids: ["u-tim"] });
  });

  it("prefers the longest name: @Anne Marie is not @Anne", () => {
    expect(findMentions("@Anne Marie please", people).map((m) => m.user_ids)).toEqual([["u-am"]]);
    expect(findMentions("@Anne please", people).map((m) => m.user_ids)).toEqual([["u-anne"]]);
  });

  it("does not match a name inside a longer word", () => {
    expect(findMentions("@Annette is out", people)).toEqual([]);
  });

  it("ends a name at punctuation", () => {
    expect(findMentions("ask @Anne.", people)[0].raw).toBe("@Anne");
    expect(findMentions("(@Anne)", people)[0].raw).toBe("@Anne");
  });

  it("reads @all as everyone, but a longer member name still wins", () => {
    expect(findMentions("@all meeting at 3", people)[0]).toMatchObject({ all: true, user_ids: [] });
    expect(findMentions("@Allan meeting at 3", people)[0]).toMatchObject({ all: false, user_ids: ["u-allan"] });
    expect(findMentions("@alliance", people)).toEqual([]);
    expect(findMentions("@all", people, { allowAll: false })).toEqual([]);
  });

  it("never reads an email address or a link as a mention", () => {
    expect(findMentions("write to anne@praxis.cm", people)).toEqual([]);
    expect(findMentions("see https://x.com/@all", people)).toEqual([]);
    expect(findMentions("a.b@Anne", people)).toEqual([]);
  });

  it("names both people who share a name", () => {
    const twins = [{ user_id: "a", name: "Joel Efala" }, { user_id: "b", name: "Joel Efala" }];
    expect(findMentions("@Joel Efala", twins)[0].user_ids).toEqual(["a", "b"]);
  });

  it("finds several, in reading order, and skips a person with no name", () => {
    const found = findMentions("@Anne and @YANKAM HAPPY LINE AUDREY", [...people, { user_id: "x", name: "" }]);
    expect(found.map((m) => m.raw)).toEqual(["@Anne", "@YANKAM HAPPY LINE AUDREY"]);
  });

  it("reads full_name as well as name", () => {
    expect(findMentions("@Joel", [{ user_id: "j", full_name: "Joel" }])[0].user_ids).toEqual(["j"]);
  });
});

describe("mentionTargets", () => {
  it("collects the people named and whether @all was used", () => {
    expect(mentionTargets("@Anne @all @Anne", people)).toEqual({ all: true, user_ids: ["u-anne"] });
    expect(mentionTargets("no names here", people)).toEqual({ all: false, user_ids: [] });
    expect(mentionTargets(null, people)).toEqual({ all: false, user_ids: [] });
  });
});

describe("activeQuery: the name being typed at the cursor", () => {
  it("opens on a bare @ and follows a name with spaces in it", () => {
    expect(activeQuery("hello @")).toEqual({ start: 6, query: "" });
    expect(activeQuery("hello @Tim")).toEqual({ start: 6, query: "Tim" });
    expect(activeQuery("@Timothee Mass")).toEqual({ start: 0, query: "Timothee Mass" });
  });

  it("does not open inside an email address, after a space, or on a new line", () => {
    expect(activeQuery("anne@pra")).toBeNull();
    expect(activeQuery("@ Tim")).toBeNull();
    expect(activeQuery("@Tim\nnext")).toBeNull();
    expect(activeQuery("no at sign")).toBeNull();
  });

  it("gives up on a query too long to be a name", () => {
    expect(activeQuery("@a b c d e")).toBeNull();
    expect(activeQuery("@" + "x".repeat(41))).toBeNull();
  });
});
