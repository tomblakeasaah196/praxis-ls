"use strict";
/**
 * SIG-23 (owner, 31/12/2026): the name a client types is looked for in the list
 * of the people who may sign. Accents, capitals and word order do not count, and
 * one small slip is allowed. Nothing looser: a wrong yes is a forged signature.
 */
const { findByName, sameName } = require("../../src/modules/master/party_signatory/signatory-name");

const person = (full_name, more = {}) => ({ signatory_id: full_name, full_name, ...more });
const LIST = [person("Hélène Dupont-Moreau"), person("Jean Paul Tamfu"), person("Li Wei"), person("Amina Sow")];
const found = (typed, list = LIST) => (findByName(list, typed) || {}).full_name || null;

describe("the same name, written another way", () => {
  test.each([
    ["Helene Dupont Moreau", "Hélène Dupont-Moreau"],
    ["DUPONT-MOREAU hélène", "Hélène Dupont-Moreau"],
    ["  tamfu   jean paul ", "Jean Paul Tamfu"],
    ["Tamfu, Jean-Paul", "Jean Paul Tamfu"],
    ["Jeanpaul Tamfu", "Jean Paul Tamfu"],
    ["wei li", "Li Wei"],
  ])("%s", (typed, expected) => expect(found(typed)).toBe(expected));
});

describe("one small slip, and only one", () => {
  test.each([
    ["Helene Dupond Moreau", "Hélène Dupont-Moreau"], // another letter
    ["Jean Paul Tamf", "Jean Paul Tamfu"], // one missing
    ["Jean Paul Tamffu", "Jean Paul Tamfu"], // one too many
    ["Jean Paul Tafmu", "Jean Paul Tamfu"], // two swapped
  ])("%s is still found", (typed, expected) => expect(found(typed)).toBe(expected));

  test.each([
    ["Jean Pail Tamfo"], // two slips
    ["Jean Tamfu"], // a name left out
    ["Jean Paul"], // no family name
    ["Tamfu"],
    ["Li Wai"], // three letters: another person's name, not a slip
    ["Amina Sou"],
    ["Paul Biya"],
    [""],
    ["   "],
    [null],
    ["42"],
  ])("%s is not", (typed) => expect(found(typed)).toBeNull());
});

test("a slip that fits two people is nobody", () => {
  const list = [person("Martin Kamga"), person("Martyn Kamga")];
  expect(found("Martin Kamga", list)).toBe("Martin Kamga");
  expect(found("Martan Kamga", list)).toBeNull();
});

test("the same person listed twice is found once", () => {
  const list = [person("Amina Sow", { signatory_id: "a" }), person("Sow Amina", { signatory_id: "b" })];
  expect(findByName(list, "amina sow").signatory_id).toBe("a");
});

test("names in another alphabet are compared too", () => {
  expect(sameName("王 小明", "王 小明")).toBe(true);
  expect(sameName("王 小明", "李 小明")).toBe(false);
});
