"use strict";

/**
 * Which language a staff email is in (EML-07, tenant test of 31/12/2026), on
 * real Postgres: the one the person works in, else the company's. Somebody who
 * already used Praxis in English kept their screens in English (migration
 * 15765), and their emails came in French.
 */

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("the language of a staff email (real Postgres)", () => {
  const repo = require("../../src/modules/notification/notification.repo");
  const language = require("../../src/shared/notifications/mail/language");
  const papers = require("../../src/modules/master/employees/employees.papers.service");
  let pool;
  let client;
  const people = {};
  const q = (sql, params) => client.query(sql, params);

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    client = await pool.connect();
    // Rolled back at the end: this suite leaves nobody, and no company, behind.
    await q("BEGIN");
    await q("SET LOCAL search_path = live, public");
    await q("UPDATE corporate_entity SET default_language = 'fr'");
    for (const [name, keys] of Object.entries({ kept: { before: "en" }, chose: { before: "en", code: "fr" }, english: { code: "en" }, never: {} })) {
      const { rows } = await q(
        "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id",
        [`${name}.${process.pid}.${Date.now()}@staff.test`, `Trial ${name}`],
      );
      people[name] = rows[0].user_id;
      for (const [key, value] of Object.entries(keys)) {
        await q("INSERT INTO user_preference (user_id, section, key, value) VALUES ($1, 'language', $2, $3::jsonb)", [people[name], key, JSON.stringify(value)]);
      }
    }
  });
  afterAll(async () => {
    if (!client) return;
    await q("ROLLBACK");
    client.release();
    await pool.end();
  });

  const WANTED = { kept: "en", chose: "fr", english: "en", never: null };

  test("an alert goes to each person in the language they work in, and to nobody else's", async () => {
    const found = await repo.activeEmailsFor(client, Object.values(people));
    for (const [name, lang] of Object.entries(WANTED)) expect([name, found.get(people[name]).language]).toEqual([name, lang]);
  });

  test("every other staff email answers the same, and falls back on the company's", async () => {
    for (const [name, lang] of Object.entries(WANTED)) expect([name, await language.personLanguage(client, people[name])]).toEqual([name, lang || "fr"]);
    await q("UPDATE corporate_entity SET default_language = 'en'");
    expect(await language.personLanguage(client, people.never)).toBe("en");
    expect(await language.personLanguage(client, people.chose)).toBe("fr");
    await q("UPDATE corporate_entity SET default_language = 'fr'");
  });

  test("in TEST too, where the practice copy knows nobody's choice", async () => {
    await q("SET LOCAL search_path = sandbox, public");
    expect(await language.personLanguage(client, people.kept)).toBe("en");
    await q("SET LOCAL search_path = live, public");
  });

  test("a request for an employee's papers is in the language of their account, else their employer's", async () => {
    const write = async (account_user_id, default_language = "fr") => {
      const sent = [];
      await papers.sendAsk(client, {
        person: { employee_id: people.kept, full_name: "Trial", email: "trial@staff.test", default_language, employer_name: "Trial Co", account_user_id },
        names: ["Identity card"], link: "https://t.test/x", kind: "request",
      }, { email: { send: async (_c, m) => { sent.push(m); return {}; } } });
      return sent[0].language;
    };
    expect(await write(people.kept)).toBe("en");
    expect(await write(people.never)).toBe("fr");
    expect(await write(null)).toBe("fr");
    // On nobody's payroll yet: nothing was chosen, so English (D13).
    expect(await write(null, null)).toBe("en");
  });

  test("a company saved without a language speaks English (16692)", async () => {
    const { rows } = await q("INSERT INTO corporate_entity (code, legal_name) VALUES ($1, 'Language trial') RETURNING default_language", [`LG${process.pid}`]);
    expect(rows[0].default_language).toBe("en");
  });
});
