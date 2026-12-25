/** Who hears the phone in French: the same answer as the app's own (language.js appLanguage), for many at once. */
"use strict";

const { frenchReaders } = require("../../src/modules/notification/notification.repo");
const { appLanguage } = require("../../src/shared/notifications/mail/language");

const SAVED = [
  { user_id: "chose-fr", key: "before", value: "en" }, { user_id: "chose-fr", key: "code", value: "fr" },
  { user_id: "chose-en", key: "code", value: "en" }, { user_id: "had-en", key: "before", value: "en" },
];
const PEOPLE = ["chose-fr", "chose-en", "had-en", "new"];
const db = ({ company = "fr", schema = "live" } = {}) => ({
  query: jest.fn(async (sql, args) => {
    if (/current_schema/.test(sql)) return { rows: [{ s: schema }] };
    if (/corporate_entity/.test(sql)) return { rows: [{ default_language: company }] };
    if (/user_preference/.test(sql)) return { rows: SAVED.filter((r) => [args[0]].flat().includes(r.user_id)) };
    return { rows: [] };
  }),
});

test.each(["fr", "en"])("the switch they pressed, else what they had before, else the company's (%s)", async (company) => {
  const french = await frenchReaders(db({ company }), PEOPLE);
  expect([...french]).toEqual(company === "fr" ? ["chose-fr", "new"] : ["chose-fr"]);
  for (const id of PEOPLE) expect(await appLanguage(db({ company }), id)).toBe(french.has(id) ? "fr" : "en");
});

test("in TEST it asks where the people are, not the practice copy", async () => {
  const client = db({ schema: "sandbox" });
  await frenchReaders(client, PEOPLE);
  expect(client.query.mock.calls.map(([sql]) => sql).find((sql) => /user_preference/.test(sql))).toContain("FROM live.user_preference");
});

test("nobody to tell asks nothing", async () => {
  const client = db();
  expect((await frenchReaders(client, [])).size).toBe(0);
  expect(client.query).not.toHaveBeenCalled();
});
