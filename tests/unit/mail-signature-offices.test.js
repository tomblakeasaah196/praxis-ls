"use strict";
/**
 * THE APPROVED SMART LS CARD (Dec 2026): two offices, notices under the card,
 * a colour of the signature's own, and nothing personal it was never asked for.
 *
 * Each of these fails silently when it regresses. A second office that is not
 * drawn, a label that appears on a one-address card, a notice that falls inside
 * the picture or a custom colour that a stale re-point outranks all still
 * render a perfectly good card, just not the one that was approved.
 */
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => {}),
  audit: jest.fn(async () => {}),
}));

const { resolve, countryName } = require("../../src/modules/mail/signature/signature.resolve");
const card = require("../../src/modules/mail/signature/signature.card");
const htmlMod = require("../../src/modules/mail/signature/signature.html");
const palette = require("../../src/modules/mail/signature/signature.palette");
const repo = require("../../src/modules/mail/signature/signature.repo");
const service = require("../../src/modules/mail/signature/signature.service");

const HEAD = {
  address_id: "a-head", type: "REGISTERED", line1: "1030, Avenue Douala Manga Bell",
  po_box: "P.O. Box 5120", city: "Douala", country: "CM", on_signature: true,
};
const EUROPE = {
  address_id: "a-eu", type: "TRADING", line1: "Rheingoldstr. 103", postal_code: "68199",
  city: "Mannheim", country: "DE", on_signature: true, label_en: "European Office",
};
const NOTICE = "New domain: we have moved to smartlsgroup.com. Mail sent to @smartls.cm still reaches us, but please update your address book.";
const CONFIDENTIAL = "CONFIDENTIALITY NOTICE: This email and any attachments are confidential and intended only for the named recipient.";

function model({ offices = [HEAD, EUROPE], lang = "en", copy = {}, ...rest } = {}) {
  return resolve({
    employee: { full_name: "Timothée Massomba", job_title: "Managing Director" },
    profile: { phone_desk: "+237 233-420-281", phone_mobile: "+237 696-122-511", pronouns: "he/him" },
    mailbox: { email_address: "timothee.massomba@smartlsgroup.com" },
    entity: {
      legal_name: "Smart Logistics & Services Ltd", website: "https://www.smartlsgroup.com/",
      street_line: HEAD.line1, po_box: HEAD.po_box, city: HEAD.city, country: HEAD.country, offices,
    },
    template: { layout: { kind: "card" }, copy_en: { motto: "Going Beyond Your Expectations...", ...copy } },
    ...rest,
  }, lang);
}

describe("offices: what the entity holds, drawn the way the card always drew an address", () => {
  test("two offices: the registered one is the Head Office, the other carries its own label", () => {
    expect(model().company.offices).toEqual([
      { label: "Head Office", lines: ["1030, Avenue Douala Manga Bell", "P.O. Box 5120, Douala, Cameroon"] },
      { label: "European Office", lines: ["Rheingoldstr. 103, 68199 Mannheim, Germany"] },
    ]);
  });

  test("ONE ADDRESS GETS NO LABEL, and the card keeps the original 650 × 325", () => {
    const m = model({ offices: [HEAD] });
    expect(m.company.offices).toEqual([
      { label: null, lines: ["1030, Avenue Douala Manga Bell", "P.O. Box 5120, Douala, Cameroon"] },
    ]);
    expect(card.size(m)).toEqual({ width: 650, height: 325, top: 220 });
    expect(card.body(m, {})).not.toContain("office-label");
  });

  test("nothing ticked: the canonical address, as before the marker existed", () => {
    const m = model({ offices: [] });
    expect(m.company.offices).toHaveLength(1);
    expect(m.company.offices[0].label).toBeNull();
    expect(m.company.offices[0].lines[0]).toBe("1030, Avenue Douala Manga Bell");
  });

  test("the card grows by exactly what the second office needs, and only downward", () => {
    // Measured against the approved PNG: 650 × 382, the top section 277.
    expect(card.size(model())).toEqual({ width: 650, height: 382, top: 277 });
    const css = card.css(palette.resolve({}, {}), palette.fonts({}), "", card.size(model()));
    expect(css).toContain("height:382px");
    expect(css).toContain("height:277px");
    // Everything else is the original's geometry, untouched.
    expect(css).toContain("height:185px");
    expect(css).toContain("width:225px");
  });

  test("rows run phone, email, each office under its label, website", () => {
    const list = card.items(card.fields(model()));
    expect(list.map((x) => (x.kind === "label" ? `[${x.text}]` : x.icon))).toEqual([
      "phone", "email", "[Head Office]", "address", "po_box", "[European Office]", "address", "website",
    ]);
  });

  test("no two icon gradients share an id", () => {
    const ids = [...card.body(model(), palette.resolve({}, {})).matchAll(/id="(sig-grad-[\w-]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("French: labels, countries and the label that was only typed in English", () => {
    const m = model({ lang: "fr" });
    expect(m.company.offices[0].label).toBe("Siège social");
    expect(m.company.offices[0].lines[1]).toBe("P.O. Box 5120, Douala, Cameroun");
    // Borrowed from English rather than left blank.
    expect(m.company.offices[1].label).toBe("European Office");
    expect(m.company.offices[1].lines[0]).toBe("Rheingoldstr. 103, 68199 Mannheim, Allemagne");
  });

  test("a country typed out in full is kept as typed", () => {
    expect(countryName("Cameroon", "en")).toBe("Cameroon");
    expect(countryName("CM", "en")).toBe("Cameroon");
  });

  test("the no-image fallback names each office", () => {
    const email = htmlMod.render(model());
    expect(email).toContain("Head Office: 1030, Avenue Douala Manga Bell, P.O. Box 5120, Douala, Cameroon");
    expect(email).toContain("European Office: Rheingoldstr. 103, 68199 Mannheim, Germany");
  });
});

describe("the person: only what the card asks for", () => {
  test("pronouns are never printed, even when a profile still carries them", () => {
    const m = model();
    expect(m.person.person_line).toBe("Timothée MASSOMBA");
    expect(JSON.stringify(m)).not.toContain("he/him");
  });

  test("one number typed as desk and mobile is printed once", () => {
    const m = model({ profile: { phone_desk: "+237 233-420-281", phone_mobile: "+237 233 420 281" } });
    expect(m.contact.phone_mobile).toBeNull();
    expect(card.fields(m).phone).toBe("+237 233-420-281");
  });

  test("the website reads as people type it, and still links with its scheme", () => {
    const m = model();
    expect(card.fields(m).website).toBe("www.smartlsgroup.com");
    m.card_png_url = null;
    const email = htmlMod.render(m);
    expect(email).toContain('href="https://www.smartlsgroup.com/"');
    expect(email).toContain(">www.smartlsgroup.com</a>");
  });
});

describe("notices: live text under the picture, never in it", () => {
  test("both notices follow the image, the label of each set bold", () => {
    const m = model({ copy: { notice: NOTICE, confidentiality: CONFIDENTIAL } });
    m.card_png_url = "https://smartls.praxisls.com/media/x.png";
    const email = htmlMod.render(m);
    const img = email.indexOf("<img");
    const notice = email.indexOf("<strong style=\"color:");
    expect(img).toBeGreaterThan(-1);
    expect(notice).toBeGreaterThan(img);
    expect(email).toContain(">New domain:</strong> we have moved to smartlsgroup.com.");
    expect(email).toContain(">CONFIDENTIALITY NOTICE:</strong> This email");
    // The confidentiality notice is not after the notice by accident.
    expect(email.indexOf("CONFIDENTIALITY")).toBeGreaterThan(email.indexOf("New domain"));
  });

  test("neither notice is drawn on the card itself", () => {
    const m = model({ copy: { notice: NOTICE, confidentiality: CONFIDENTIAL } });
    const doc = card.document(m, palette.resolve({}, {}), palette.fonts({}), "");
    expect(doc).not.toContain("New domain");
    expect(doc).not.toContain("CONFIDENTIALITY");
  });

  test("a French email with only English notices carries the English ones", () => {
    const m = model({ lang: "fr", copy: { notice: NOTICE } });
    expect(m.company.notice).toBe(NOTICE);
  });

  test("the notices are part of the text a blocked-image client and the text part get", () => {
    expect(htmlMod.textContent(model({ copy: { notice: NOTICE } }))).toContain(NOTICE);
  });
});

describe("colours of the signature's own", () => {
  const SEEDED = { kind: "card", surface_color: "#f0f8fd", surface_deep_color: "#e0f2fe", warm_deep_color: "#f97316" };
  // Smart LS's Appearance: all orange, no blue to point at.
  const ORANGE_BRAND = { primary: "#F5821F", accentDeep: "#D06410" };

  test("a custom colour paints its role, over an all-orange brand", () => {
    const p = palette.resolve(ORANGE_BRAND, { ...SEEDED, ink_color: "#0d5c8a", glow_color: "#1fa2e1", warm_color: "#ff8c00" });
    expect([p.ink, p.glow, p.warm]).toEqual(["#0d5c8a", "#1fa2e1", "#ff8c00"]);
    // The approved card's tints and deep orange are the seeded ones, kept.
    expect([p.surface, p.surfaceDeep, p.warmDeep]).toEqual(["#f0f8fd", "#e0f2fe", "#f97316"]);
  });

  test("the editor is told which roles are custom", () => {
    const roles = palette.roles(ORANGE_BRAND, { ink_color: "#0d5c8a" });
    const ink = roles.find((r) => r.role === "ink");
    expect(ink).toMatchObject({ source: "custom", is_custom: true, is_repointed: false, hex: "#0d5c8a" });
    expect(roles.find((r) => r.role === "glow").is_custom).toBe(false);
  });

  describe("saving", () => {
    let saved;
    beforeEach(() => {
      saved = null;
      jest.spyOn(repo, "getTemplate").mockImplementation(async () => ({
        signature_template_id: "t1", key: "signature_card", is_default: true,
        layout: { kind: "card", ink_from: "secondary", glow_from: "primary" },
      }));
      jest.spyOn(repo, "updateTemplate").mockImplementation(async (_c, id, fields) => {
        saved = fields.layout;
        return { signature_template_id: id, key: "signature_card", layout: fields.layout };
      });
      jest.spyOn(repo, "deleteAllCached").mockResolvedValue(0);
      jest.spyOn(repo, "loadBranding").mockResolvedValue(ORANGE_BRAND);
    });
    afterEach(() => jest.restoreAllMocks());

    test("A CUSTOM COLOUR CLEARS THE RE-POINT, or the re-point would keep winning", async () => {
      const out = await service.savePalette({}, "t1", { ink: "#0D5C8A", glow: "#1FA2E1" });
      expect(saved).toEqual({ kind: "card", ink_color: "#0d5c8a", glow_color: "#1fa2e1" });
      expect(out.roles.find((r) => r.role === "ink")).toMatchObject({ source: "custom", hex: "#0d5c8a" });
    });

    test("back to the brand default clears both the re-point and the custom colour", async () => {
      repo.getTemplate.mockResolvedValue({ signature_template_id: "t1", layout: { kind: "card", ink_color: "#0d5c8a", ink_from: "accent" } });
      await service.savePalette({}, "t1", { ink: null });
      expect(saved).toEqual({ kind: "card" });
    });

    test("a brand colour by name is still a re-point", async () => {
      await service.savePalette({}, "t1", { warm: "accentDeep" });
      expect(saved).toMatchObject({ warm_from: "accentDeep" });
    });
  });
});

describe("the company's words, and its addresses, edited from Signatures", () => {
  afterEach(() => jest.restoreAllMocks());

  test("saving the notices keeps the motto in the same blob", async () => {
    let written;
    jest.spyOn(repo, "getTemplate").mockResolvedValue({
      signature_template_id: "t1", key: "signature_card",
      copy_en: { motto: "Going Beyond Your Expectations..." }, copy_fr: { motto: "Au-delà de vos attentes..." },
    });
    jest.spyOn(repo, "updateTemplate").mockImplementation(async (_c, id, fields) => {
      written = fields;
      return { signature_template_id: id, key: "signature_card", ...fields };
    });
    jest.spyOn(repo, "deleteAllCached").mockResolvedValue(0);
    await service.saveNotices({}, "t1", { notice: { en: ` ${NOTICE} ` }, confidentiality: { fr: "AVIS" } });
    expect(written.copy_en).toEqual({ motto: "Going Beyond Your Expectations...", notice: NOTICE });
    expect(written.copy_fr).toEqual({ motto: "Au-delà de vos attentes...", confidentiality: "AVIS" });
  });

  test("with nothing ticked yet, the canonical address reads as ticked", async () => {
    jest.spyOn(repo, "loadPerson").mockResolvedValue({ entity_id: "e1" });
    jest.spyOn(repo, "loadEntity").mockResolvedValue({ entity_id: "e1", legal_name: "Smart LS" });
    jest.spyOn(repo, "listAddresses").mockResolvedValue([
      { ...HEAD, country_code: "CM", on_signature: false },
      { ...EUROPE, country_code: "DE", on_signature: false, label_en: null },
    ]);
    const out = await service.getAddresses({}, { userId: "u1" });
    expect(out.entity).toEqual({ entity_id: "e1", name: "Smart LS" });
    expect(out.addresses.map((a) => [a.address_id, a.on_signature])).toEqual([["a-head", true], ["a-eu", false]]);
    expect(out.addresses[1].text).toBe("Rheingoldstr. 103, 68199 Mannheim, Germany");
  });

  test("an address of another entity is never written", async () => {
    jest.spyOn(repo, "listAddresses").mockResolvedValue([{ ...HEAD, country_code: "CM" }]);
    const marks = jest.spyOn(repo, "saveAddressMarks").mockResolvedValue();
    jest.spyOn(repo, "deleteAllCached").mockResolvedValue(0);
    jest.spyOn(repo, "loadEntity").mockResolvedValue({ entity_id: "e1" });
    await service.saveAddresses({}, {
      entity_id: "e1",
      addresses: [
        { address_id: "a-head", on_signature: true },
        { address_id: "a-elsewhere", on_signature: true },
      ],
    });
    expect(marks.mock.calls[0][2].map((m) => m.address_id)).toEqual(["a-head"]);
  });

  test("switching the layout carries the notices with the motto", async () => {
    jest.spyOn(repo, "getTemplate").mockResolvedValue({ signature_template_id: "t2", is_default: false, copy_en: {}, copy_fr: {} });
    jest.spyOn(repo, "defaultTemplate").mockResolvedValue({
      copy_en: { motto: "M", notice: NOTICE, confidentiality: CONFIDENTIAL }, copy_fr: {},
    });
    jest.spyOn(repo, "setCompanyDefault").mockResolvedValue({});
    let written;
    jest.spyOn(repo, "updateTemplate").mockImplementation(async (_c, id, f) => {
      written = f;
      return { signature_template_id: id, key: "k" };
    });
    jest.spyOn(repo, "deleteAllCached").mockResolvedValue(0);
    await service.updateTemplate({}, "t2", { is_default: true });
    expect(written.copy_en).toEqual({ motto: "M", notice: NOTICE, confidentiality: CONFIDENTIAL });
  });
});
