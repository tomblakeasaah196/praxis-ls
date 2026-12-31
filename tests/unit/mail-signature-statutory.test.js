/**
 * What § 35a GmbHG makes a German company print on every email (MAI-38).
 *
 * It fails silently: an email without the line looks perfectly fine to whoever
 * sends it. So each way it could go missing is played here, and so is the
 * company of another country, whose signature must not move by a character.
 */
"use strict";

const statutory = require("../../src/modules/mail/signature/signature.statutory");
const { writtenLanguage, resolveLanguage } = require("../../src/modules/mail/signature/language");
const { gaps } = require("../../src/modules/mail/signature/signature.gaps");
const { resolve } = require("../../src/modules/mail/signature/signature.resolve");
const repo = require("../../src/modules/mail/signature/signature.repo");
const brandLogo = require("../../src/services/brand-logo.service");
const service = require("../../src/modules/mail/signature/signature.service");

const REGISTER = { registration_id: "reg-1", country_code: "DE", kind: "HRB", number: "HRB 123456", issuing_authority: "Registergericht Musterstadt" };
const UG = {
  entity_id: "de-1", legal_name: "Muster Logistik UG (haftungsbeschränkt)", legal_form: "UG", legal_form_code: "63KS", country_code: "DE",
  share_capital: 1000, share_capital_currency: "EUR", registrations: [REGISTER],
};
const FACTS = { seat: "Musterstadt", seat_id: "addr-1", directors: [{ name: "Anna Muster", person_id: "p-1" }, { name: "Ben Beispiel", person_id: null }] };
const german = (over = {}, facts = {}) => {
  const e = { ...UG, ...over };
  return { ...e, statutory: statutory.particulars(e, { ...FACTS, ...facts }) };
};
const SARL = { entity_id: "cm-1", legal_name: "Exemple Transit SARL", legal_form: "SARL", country_code: "CM", share_capital: 1000000, share_capital_currency: "XAF", rccm: "RC/XXX/2020/B/1", niu: "M000000000000X" };

const LINE = {
  de: "Muster Logistik UG (haftungsbeschränkt) · Sitz: Musterstadt · Registergericht: Amtsgericht Musterstadt · Handelsregister: HRB 123456 · Geschäftsführer: Anna Muster, Ben Beispiel",
  en: "Muster Logistik UG (haftungsbeschränkt) · Registered office: Musterstadt · Register court: Amtsgericht Musterstadt · Commercial register: HRB 123456 · Managing directors: Anna Muster, Ben Beispiel",
  fr: "Muster Logistik UG (haftungsbeschränkt) · Siège social\u00a0: Musterstadt · Tribunal du registre\u00a0: Amtsgericht Musterstadt · Registre du commerce\u00a0: HRB 123456 · Gérants\u00a0: Anna Muster, Ben Beispiel",
};

describe("which company", () => {
  test.each([
    [{ legal_form: "GmbH" }, "GmbH"],
    [{ legal_form: "Gesellschaft mit beschränkter Haftung" }, "GmbH"],
    [{ legal_form: "gGmbH" }, "gGmbH"],
    [{ legal_form: "UG" }, "UG"],
    [{ legal_form: "UG (haftungsbeschränkt)" }, "UG"],
    [{ legal_form: "GmbH UG" }, "UG"],
    [{ legal_form: "anything", legal_form_code: "2HBR" }, "GmbH"],
    [{ legal_form: "GmbH & Co. KG" }, null],
    [{ legal_form: "KG", legal_form_code: "8Z6G" }, null],
    [{ legal_form: "AG" }, null],
    [{ legal_form: null, legal_name: "Looks Like One GmbH" }, null],
  ])("in Germany, %j", (e, form) => {
    expect(statutory.formOf({ country_code: "DE", ...e })).toBe(form);
  });

  test("the country decides: the same letters elsewhere are another law", () => {
    expect(statutory.formOf({ country_code: "AT", legal_form: "GmbH" })).toBeNull();
    expect(statutory.formOf(SARL)).toBeNull();
    expect(statutory.particulars(SARL, FACTS)).toBeNull();
  });
});

describe("the line", () => {
  test.each(["de", "en", "fr"])("in %s", (lang) => {
    expect(statutory.line(german().statutory, lang)).toBe(LINE[lang]);
  });

  test("never the share capital: it would call for the unpaid contributions too", () => {
    for (const lang of ["de", "en", "fr"]) expect(statutory.line(german().statutory, lang)).not.toMatch(/1.?000|EUR|apital/);
  });

  test.each([
    ["Muster Logistik", "UG", "Muster Logistik UG (haftungsbeschränkt)"],
    ["Muster Logistik UG", "UG", "Muster Logistik UG (haftungsbeschränkt)"],
    ["Muster Logistik", "GmbH", "Muster Logistik GmbH"],
    ["Muster Logistik GmbH", "GmbH", "Muster Logistik GmbH"],
    ["Muster Steuerberatungsgesellschaft mbH", "GmbH", "Muster Steuerberatungsgesellschaft mbH"],
  ])("%s, a %s, is printed %s", (name, form, printed) => {
    expect(statutory.nameWithForm(name, form)).toBe(printed);
  });

  test.each([
    ["123456", "Musterstadt"],
    ["HRB 123456", "Amtsgericht Musterstadt"],
    ["HRB123456", "Handelsregister des Amtsgerichts Musterstadt"],
  ])("a number typed %s and a court typed %s read the same", (number, court) => {
    const p = german({ registrations: [{ ...REGISTER, number, issuing_authority: court }] }).statutory;
    expect([p.number, p.court]).toEqual(["HRB 123456", "Amtsgericht Musterstadt"]);
  });

  test("one director is one, and the same person filed twice is printed once", () => {
    const p = german({}, { directors: [{ name: "Anna Muster" }, { name: "anna  muster" }] }).statutory;
    expect(statutory.line(p, "en")).toMatch(/Managing director: Anna Muster$/);
  });
});

describe("missing details: the line prints what is there and the list says the rest", () => {
  const ALL = { hr: true, entity: true, brand: true, template: true };
  const list = (entity, can = ALL) => gaps(resolve({ entity, template: { layout: { kind: "card" } } }), can);
  const law = (entity, can) => list(entity, can).filter((g) => /register_|director|legal_form/.test(g.key));

  test("nothing is asked of a complete company, nor of one from another country", () => {
    expect(law(german())).toEqual([]);
    expect(law(SARL)).toEqual([]);
  });

  test("no register, no seat, no director", () => {
    const e = german({ registrations: [] }, { seat: null, seat_id: null, directors: [] });
    expect(statutory.line(e.statutory, "de")).toBe("Muster Logistik UG (haftungsbeschränkt)");
    const base = "/master/corporate-entities/de-1?tab=";
    expect(Object.fromEntries(law(e).map((g) => [g.key, g.href]))).toEqual({
      register_seat: `${base}Contacts+%26+addresses&edit=addresses&row=new&field=city`,
      register_court: `${base}Identity+%26+registrations&edit=registrations&row=new&field=issuing_authority`,
      register_number: `${base}Identity+%26+registrations&edit=registrations&row=new&field=number`,
      directors: `${base}People+%26+shareholding&edit=people&row=new&field=full_name`,
    });
  });

  test("a register entry without its number opens that entry", () => {
    const [g, ...rest] = law(german({ registrations: [{ ...REGISTER, number: null }] }));
    expect(rest).toEqual([]);
    expect(g).toMatchObject({ key: "register_number", href: expect.stringContaining("row=reg-1&field=number") });
  });

  test("a director known by an initial still prints, and opens that person", () => {
    const e = german({}, { directors: [{ name: "A. Muster", person_id: "p-1" }] });
    expect(statutory.line(e.statutory, "de")).toMatch(/Geschäftsführer: A\. Muster$/);
    expect(law(e)).toEqual([expect.objectContaining({ key: "director_first_name", href: expect.stringContaining("row=p-1&field=full_name") })]);
  });

  test("a director the reader may not see gets no link and is not named", () => {
    const [g] = law(german({}, { directors: [{ name: "A. Muster", person_id: null }] }));
    expect(g).toMatchObject({ key: "director_first_name", href: null });
    expect(g.where).toBeTruthy();
    expect(JSON.stringify(g)).not.toContain("Muster");
  });

  test("a German company with no legal form is asked for it; whoever may not edit is told whom to ask", () => {
    const e = { ...UG, legal_form: null, legal_form_code: null };
    expect(law(e)[0]).toMatchObject({ key: "legal_form", href: expect.stringContaining("field=legal_form") });
    expect(law(e, {})[0]).toMatchObject({ href: null, owner: "an administrator" });
  });

  test.each([
    ["Anna Muster", true], ["MUSTER Anna", true], ["Dr. Anna Muster", true], ["Anna-M. Muster", true], ["Anna von Muster", true], ["Ben Beispiel", true],
    ["A. Muster", false], ["A Muster", false], ["A.-M. Muster", false], ["Th. Muster", false], ["Dr. Muster", false], ["A. von Muster", false], ["Muster", false],
  ])("%s has a first name written out: %s", (name, yes) => {
    expect(statutory.hasWrittenFirstName(name)).toBe(yes);
  });
});

describe("the language is the email's own", () => {
  test.each([
    ["Sehr geehrte Damen und Herren, anbei erhalten Sie unser Angebot für den Transport. Mit freundlichen Grüßen", "de"],
    ["Dear Sir, please find attached our offer for the shipment. Kind regards", "en"],
    ["Bonjour Madame, veuillez trouver ci-joint notre offre pour le transport. Cordialement", "fr"],
    ["OK", null],
  ])("%s", (body, lang) => expect(writtenLanguage(body)).toBe(lang));

  test("the signature itself still knows two languages only", () => {
    expect(resolveLanguage({ partyLanguage: "de" })).toBe("en");
  });
});

/* ── Through the service: every kind of email ─────────────────────────────── */

describe("an email from the company", () => {
  const template = (over = {}) => ({ signature_template_id: "tpl", layout: { kind: "classic", ...over }, copy_en: {}, copy_fr: {} });
  const box = { email_address: "info@example.test", kind: "SHARED", label_en: "Customer Service" };
  const db = (mailbox) => ({ query: jest.fn(async (sql) => ({ rows: /FROM email_connection c/.test(sql) && mailbox ? [mailbox] : [] })) });
  let company; let profile; let tpl; let stored;

  beforeEach(() => {
    company = german(); profile = { is_enabled: true }; tpl = template(); stored = new Map();
    jest.spyOn(repo, "loadPerson").mockResolvedValue({ user_id: "u1", employee_full_name: "Carla Exemple", job_title: "Sales", entity_id: "de-1" });
    jest.spyOn(repo, "getProfile").mockImplementation(async () => profile);
    jest.spyOn(repo, "loadEntity").mockImplementation(async () => company);
    jest.spyOn(repo, "loadBranding").mockResolvedValue({});
    jest.spyOn(repo, "defaultTemplate").mockImplementation(async () => tpl);
    jest.spyOn(repo, "sharedAcrossTheWall").mockResolvedValue(true);
    jest.spyOn(brandLogo, "entityLogo").mockResolvedValue(null);
    jest.spyOn(repo, "getCached").mockImplementation(async (_c, q) => stored.get(q.userId || q.identityKey) || null);
    jest.spyOn(repo, "putCached").mockImplementation(async (_c, r) => { stored.set(r.user_id || r.identity_key, r); return r; });
  });
  afterEach(() => jest.restoreAllMocks());

  const carries = (r, lang = "en") => {
    expect(r.text.endsWith(LINE[lang])).toBe(true);
    expect(r.html.replace(/<[^>]+>/g, "")).toContain(LINE[lang]);
    expect(r.html).toContain(`<td lang="${lang}"`);
  };

  test("a person's own mailbox, with show_legal off", async () => {
    const r = await service.resolveFor(db(), { userId: "u1" });
    expect(r.text).toContain("Carla EXEMPLE");
    carries(r);
  });

  test("a shared mailbox signing as a team, though both companies work in it", async () => {
    const r = await service.resolveFor(db(box), { userId: "u1", connectionId: "c1", signAs: "TEAM_AND_ME" });
    expect(r.text).toContain("Customer Service");
    expect(r.text).not.toContain("Carla");
    carries(r);
  });

  test("a system email", async () => {
    carries(await service.resolveFor(db(), { system: true, identity: { purpose: "NOTIFICATIONS", entity_id: "de-1" } }));
  });

  test("the card layout: text beside the picture, not in it", async () => {
    tpl = template({ kind: "card" });
    const png = require("../../src/modules/mail/signature/signature.png");
    jest.spyOn(png, "render").mockRejectedValue(new Error("no browser here"));
    carries(await service.resolveFor(db(), { userId: "u1" }));
  });

  test("the language follows the message, and one cached signature serves all three", async () => {
    const say = (writtenText) => service.resolveFor(db(), { userId: "u1", language: "en", writtenText });
    carries(await say("Sehr geehrte Damen und Herren, anbei erhalten Sie unser Angebot. Mit freundlichen Grüßen"), "de");
    const fr = await say("Bonjour, veuillez trouver ci-joint notre offre pour le transport. Cordialement");
    carries(fr, "fr");
    expect(fr.cached).toBe(true);
    expect(stored.get("u1").content).not.toContain("HRB");
  });

  test("a director who changed is on the very next email", async () => {
    await service.resolveFor(db(), { userId: "u1" });
    company = german({}, { directors: [{ name: "Dora Neu" }] });
    expect((await service.resolveFor(db(), { userId: "u1" })).text).toMatch(/Managing director: Dora Neu$/);
  });

  test("a client whose language is German reads it in German", async () => {
    carries(await service.resolveFor(db(), { userId: "u1", partyLanguage: "de" }), "de");
  });

  test("somebody who switched their signature off sends the line alone", async () => {
    profile = { is_enabled: false };
    const r = await service.resolveFor(db(), { userId: "u1" });
    expect(r.text).toBe(LINE.en);
    carries(r);
    // It is not a signature to paste into Outlook.
    await expect(service.signatureForUse(db(), { userId: "u1" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  test("the template's own legal line gives way: it would print the share capital", async () => {
    tpl = template({ show_legal: true });
    const r = await service.resolveFor(db(), { userId: "u1" });
    expect(r.text).not.toMatch(/share capital|1000/);
    carries(r);
  });

  describe("from another country, exactly as before", () => {
    beforeEach(() => { company = { ...SARL }; });

    test.each([[false], [true]])("show_legal %s", async (showLegal) => {
      tpl = template({ show_legal: showLegal });
      const r = await service.resolveFor(db(), { userId: "u1", writtenText: "Sehr geehrte Damen und Herren, anbei unser Angebot. Mit freundlichen Grüßen" });
      expect(r.html).toBe(stored.get("u1").content);
      expect(r).not.toHaveProperty("legal_line");
      expect(r.model).not.toHaveProperty("statutory");
      expect(r.text.includes("RCCM RC/XXX/2020/B/1")).toBe(showLegal);
      expect(r.text.includes("share capital 1000000 XAF")).toBe(showLegal);
    });

    test("switched off means nothing at all, and so does asking for the line alone", async () => {
      expect(await service.resolveFor(db(), { system: true, legalOnly: true })).toMatchObject({ html: "", disabled: true });
      profile = { is_enabled: false };
      expect(await service.resolveFor(db(), { userId: "u1" })).toMatchObject({ html: "", disabled: true });
    });
  });
});

describe("an email that signs itself", () => {
  const email = require("../../src/services/email.service");
  const send = async (over) => {
    const tx = { sendMail: jest.fn(async () => ({ messageId: "m" })) };
    await email.send({ query: async () => ({ rows: [] }) }, { to: "a@example.test", subject: "s", html: "<p>Hello</p>", text: "Hello", signature: "none", ...over }, tx);
    return tx.sendMail.mock.calls[0][0];
  };
  let load;
  beforeEach(() => { load = jest.spyOn(repo, "loadEntity").mockResolvedValue(german()); });
  afterEach(() => jest.restoreAllMocks());

  test("carries the line of the company it is sent for", async () => {
    const mail = await send({ entityId: "de-1" });
    expect(load).toHaveBeenCalledWith(expect.anything(), "de-1");
    expect(mail.text).toContain(LINE.en);
    expect(mail.html).toContain("HRB 123456");
  });

  test("and nothing when it is another country's, or nobody said whose it is", async () => {
    expect((await send({})).text).toBe("Hello");
    expect(load).not.toHaveBeenCalled();
    load.mockResolvedValue(SARL);
    expect((await send({ entityId: "cm-1" })).text).toBe("Hello");
  });
});

describe("what is read of a company", () => {
  const ask = async (company, tables = {}) => {
    const asked = [];
    const client = {
      query: async (sql) => {
        asked.push(sql);
        if (/FROM corporate_entity ce/.test(sql)) return { rows: [company] };
        if (/FROM entity_registration/.test(sql)) return { rows: tables.registrations || [] };
        if (/SELECT \* FROM entity_address/.test(sql)) return { rows: tables.addresses || [] };
        if (/FROM entity_person/.test(sql)) return { rows: tables.people || [] };
        return { rows: [] };
      },
    };
    return { entity: await repo.loadEntity(client, company.entity_id), asked };
  };
  const reg = { ...REGISTER, entity_id: "de-1" };

  test("the seat is the registered office's town, never another address's", async () => {
    const other = { address_id: "a2", entity_id: "de-1", type: "TRADING", is_primary: true, is_active: true, city: "Anderswo", country_code: "DE" };
    const seat = { ...other, address_id: "a1", type: "REGISTERED", is_primary: false, city: "Musterstadt" };
    const people = [{ person_id: "p-1", full_name: "Anna Muster" }];
    const read = async (addresses) => (await ask(UG, { registrations: [reg], addresses, people })).entity.statutory;
    expect(await read([other, seat])).toMatchObject({ seat: "Musterstadt", seat_id: "a1", number: "HRB 123456", directors: [{ name: "Anna Muster", person_id: "p-1" }] });
    expect(await read([other])).toMatchObject({ seat: null, seat_id: null });
  });

  test("a company of another country costs no question about its people", async () => {
    const { entity, asked } = await ask(SARL);
    expect(entity).not.toHaveProperty("statutory");
    expect(asked.join("\n")).not.toContain("entity_person");
  });
});
