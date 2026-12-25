"use strict";
/**
 * The candidate page and its rules (14760, owner request 1 Dec 2026).
 *
 * Each block pins a decision that would be easy to reverse without noticing
 * what it cost:
 *
 *   1. PERMANENT DELETE has exactly two doors: a DRAFT, or a role nobody
 *      applied to. A role with one real applicant can only be closed, and the
 *      ledger entry never carries the careers token.
 *   2. A MENTION OF SOMEONE WITHOUT ACCESS OPENS ONE CANDIDATE TO THEM for
 *      fourteen days, extends rather than stacks, and notifies them; a mention
 *      of someone WITH access only notifies.
 *   3. THE GATE lets a live grant READ that one candidate and nothing else, and
 *      never lets a grant write.
 *   4. TEMPLATES escape what a stranger typed, render dates day-first, and
 *      leave no braces behind.
 *   5. A DOCUMENT REQUEST stores only the token's hash, refuses an unknown
 *      token like an expired one, and tells the recruiter when the LAST item
 *      arrives (and not before).
 *   6. The sanitisers keep structure and drop script, in a real Node process
 *      (sanitize-html's ESM parser cannot load under jest).
 */

jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => null),
  audit: jest.fn(async () => null),
  resolveActorId: jest.fn(async () => null),
}));
// A marker, not the real thing: the real one is exercised in a child process
// at the bottom of this file.
// Who hears of a note, and how, is notify-note's: proved on a real database in
// tests/integration/notes-tell-people.test.js. Here: what it is asked.
jest.mock("../../src/shared/notifications/notify-note", () => ({ tellNote: jest.fn(async () => ({ named: [], told: [] })) }));
jest.mock("sanitize-html", () => {
  const fn = (html, opts) => {
    if (opts && Array.isArray(opts.allowedTags) && opts.allowedTags.length === 0) {
      return String(html || "").replace(/<[^>]*>/g, "");
    }
    return String(html || "").replace(/<script[\s\S]*?<\/script>/gi, "");
  };
  return fn;
});

const { execFileSync } = require("child_process");
const path = require("path");
const { emitEvent, audit } = require("../../src/shared/events/emit");
const vacancyRepo = require("../../src/modules/hr/vacancy/vacancy.repo");
const vacancyService = require("../../src/modules/hr/vacancy/vacancy.service");
const siteMedia = require("../../src/modules/site/site_settings/site_settings.media");
const repo = require("../../src/modules/hr/candidate/candidate.repo");
const notes = require("../../src/shared/notifications/notify-note");
const service = require("../../src/modules/hr/candidate/candidate.service");
const templates = require("../../src/modules/hr/candidate/candidate.templates");
const { requireCandidate } = require("../../src/modules/hr/candidate/candidate.access");
const identityCache = require("../../src/shared/cache/identity-cache");

const client = { query: jest.fn(async () => ({ rows: [], rowCount: 0 })) };
const actor = { user_id: "11111111-1111-4111-8111-111111111111", display_name: "Ada Recruiter" };

beforeEach(() => {
  jest.restoreAllMocks();
  emitEvent.mockClear();
  audit.mockClear();
  client.query.mockClear();
});

/* ── 1. permanent delete ─────────────────────────────────────────────────── */

describe("vacancy.deletePermanently", () => {
  const V = "22222222-2222-4222-8222-222222222222";
  const row = (over = {}) => ({ vacancy_id: V, title: "Driver", status: "OPEN", department: "Fleet", public_token: "SECRET", ...over });

  it("deletes a role nobody applied to, whatever its status", async () => {
    jest.spyOn(vacancyRepo, "findById").mockResolvedValue(row({ status: "OPEN" }));
    jest.spyOn(vacancyRepo, "countApplicants").mockResolvedValue(0);
    const del = jest.spyOn(vacancyRepo, "hardDelete").mockResolvedValue(true);
    const out = await vacancyService.deletePermanently(client, { id: V, actor });
    expect(del).toHaveBeenCalledWith(client, V);
    expect(out).toEqual({ deleted: true, vacancy_id: V, applicants_removed: 0 });
  });

  it("deletes a DRAFT even with hand-added applicants", async () => {
    jest.spyOn(vacancyRepo, "findById").mockResolvedValue(row({ status: "DRAFT" }));
    jest.spyOn(vacancyRepo, "countApplicants").mockResolvedValue(2);
    jest.spyOn(vacancyRepo, "hardDelete").mockResolvedValue(true);
    const out = await vacancyService.deletePermanently(client, { id: V, actor });
    expect(out.applicants_removed).toBe(2);
  });

  it.each(["OPEN", "PAUSED", "CLOSED"])("refuses a %s role with applicants: it can only be closed", async (status) => {
    jest.spyOn(vacancyRepo, "findById").mockResolvedValue(row({ status }));
    jest.spyOn(vacancyRepo, "countApplicants").mockResolvedValue(1);
    const del = jest.spyOn(vacancyRepo, "hardDelete").mockResolvedValue(true);
    await expect(vacancyService.deletePermanently(client, { id: V, actor })).rejects.toMatchObject({
      code: "VACANCY_HAS_APPLICANTS",
      status: 422,
    });
    expect(del).not.toHaveBeenCalled();
  });

  it("archives the careers photograph first, and never writes the token into the ledger", async () => {
    jest.spyOn(vacancyRepo, "findById").mockResolvedValue(row({ cover_vault_id: "c" }));
    jest.spyOn(vacancyRepo, "countApplicants").mockResolvedValue(0);
    jest.spyOn(vacancyRepo, "hardDelete").mockResolvedValue(true);
    const removed = jest.spyOn(siteMedia, "remove").mockResolvedValue(null);
    await vacancyService.deletePermanently(client, { id: V, actor });
    expect(removed).toHaveBeenCalledWith(client, expect.objectContaining({ slot: "vacancy-cover", ownerId: V }));
    const entry = audit.mock.calls.map((c) => c[1]).find((a) => a.action === "vacancy.deleted_permanently");
    expect(entry).toBeTruthy();
    expect(JSON.stringify(entry)).not.toContain("SECRET");
    expect(entry.before).toEqual({ title: "Driver", status: "OPEN", department: "Fleet", applicants: 0 });
  });

  it("answers null for a vacancy that does not exist", async () => {
    jest.spyOn(vacancyRepo, "findById").mockResolvedValue(null);
    expect(await vacancyService.deletePermanently(client, { id: V, actor })).toBeNull();
  });
});

/* ── 2. notes and mentions ───────────────────────────────────────────────── */

describe("candidate.addNote", () => {
  const A = "33333333-3333-4333-8333-333333333333";
  const applicant = { applicant_id: A, full_name: "Marie Nguema", vacancy_id: null, vacancy_scope_id: null };
  const insider = { user_id: "44444444-4444-4444-8444-444444444444", full_name: "Hiring Lead", has_access: true };
  const outsider = { user_id: "55555555-5555-4555-8555-555555555555", full_name: "Ops Manager", has_access: false };

  beforeEach(() => {
    jest.spyOn(repo, "get").mockResolvedValue(applicant);
    jest.spyOn(repo, "insertNote").mockImplementation(async (_c, row) => ({ candidate_note_id: "n1", ...row }));
    notes.tellNote.mockReset().mockResolvedValue({ named: [], told: [] });
  });

  it("opens the candidate to a mentioned colleague with no access, for fourteen days, and tells the whole recruitment team", async () => {
    jest.spyOn(repo, "liveGrant").mockResolvedValue(null);
    const insert = jest.spyOn(repo, "insertGrant").mockImplementation(async (_c, row) => ({ candidate_view_grant_id: "g", ...row }));
    jest.spyOn(repo, "peopleOn").mockResolvedValue(["panel-1"]);
    jest.spyOn(repo, "admitted").mockResolvedValue([outsider.user_id]);
    notes.tellNote.mockResolvedValue({ named: [insider.user_id, outsider.user_id], told: [insider.user_id, outsider.user_id, "recruiter-2"] });
    const before = Date.now();
    const out = await service.addNote(client, {
      id: A, bodyHtml: "<p>Please look <strong>@Ops Manager</strong></p>", mentions: [insider, outsider], actor,
    });
    expect(insert).toHaveBeenCalledTimes(1);
    const grant = insert.mock.calls[0][1];
    expect(grant.user_id).toBe(outsider.user_id);
    const days = (new Date(grant.expires_at).getTime() - before) / 86400000;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThan(14.1);
    expect(notes.tellNote).toHaveBeenCalledTimes(1);
    expect(notes.tellNote).toHaveBeenCalledWith(client, expect.objectContaining({
      moduleKey: "MOD-11", entityRef: `applicant:${A}`, url: `/hr/candidates/${A}`, title: "Marie Nguema",
      text: "Please look @Ops Manager", actorId: actor.user_id,
      everyone: true, named: [insider.user_id, outsider.user_id], on: ["panel-1"], admitted: [outsider.user_id],
    }));
    expect(out.told).toBe(3);
    expect(out.reached.find((r) => r.user_id === insider.user_id).granted_until).toBeNull();
    expect(out.reached.find((r) => r.user_id === outsider.user_id).granted_until).toBeTruthy();
  });

  it("extends a live grant instead of stacking a second one", async () => {
    jest.spyOn(repo, "liveGrant").mockResolvedValue({ candidate_view_grant_id: "live" });
    const extend = jest.spyOn(repo, "extendGrant").mockResolvedValue({ candidate_view_grant_id: "live", expires_at: new Date() });
    const insert = jest.spyOn(repo, "insertGrant");
    await service.addNote(client, { id: A, bodyHtml: "<p>again</p>", mentions: [outsider], actor });
    expect(extend).toHaveBeenCalledWith(client, "live", expect.any(Date));
    expect(insert).not.toHaveBeenCalled();
  });

  it("does not notify or grant the author for mentioning themselves", async () => {
    const insert = jest.spyOn(repo, "insertGrant");
    await service.addNote(client, {
      id: A, bodyHtml: "<p>note to self</p>", mentions: [{ user_id: actor.user_id, full_name: "Ada", has_access: false }], actor,
    });
    expect(notes.tellNote.mock.calls[0][1].named).toEqual([]);
    expect(insert).not.toHaveBeenCalled();
  });

  it("refuses an empty note and strips script from a saved one", async () => {
    await expect(service.addNote(client, { id: A, bodyHtml: "<p></p>", actor })).rejects.toMatchObject({ status: 422 });
    const saved = await service.addNote(client, { id: A, bodyHtml: "<p>ok</p><script>alert(1)</script>", actor });
    expect(saved.body_html).not.toMatch(/script/i);
  });

  it("only the author edits a note's words", async () => {
    jest.spyOn(repo, "getNote").mockResolvedValue({ candidate_note_id: "n1", author_user_id: "someone-else" });
    await expect(
      service.updateNote(client, { id: A, noteId: "n1", patch: { body_html: "<p>x</p>" }, actor }),
    ).rejects.toMatchObject({ code: "NOT_AUTHOR", status: 403 });
    // …but anyone who can edit may pin it.
    const upd = jest.spyOn(repo, "updateNote").mockResolvedValue({ pinned: true });
    await service.updateNote(client, { id: A, noteId: "n1", patch: { pinned: true }, actor });
    expect(upd).toHaveBeenCalledWith(client, "n1", { pinned: true });
  });
});

/* ── 3. the gate ─────────────────────────────────────────────────────────── */

describe("requireCandidate", () => {
  const A = "66666666-6666-4666-8666-666666666666";
  const reqFor = (over = {}) => ({
    params: { id: A },
    user: { user_id: "u1", role_ids: ["r1"], is_ceo: false },
    identityDb: (fn) => fn({}),
    tenantDb: (fn) => fn(client),
    ...over,
  });
  const run = (mw, req) =>
    new Promise((resolve, reject) => mw(req, {}, (err) => (err ? reject(err) : resolve(req))));

  it("passes a recruiter through the module grant", async () => {
    jest.spyOn(identityCache, "getGrants").mockResolvedValue([{ can_read: true }]);
    jest.spyOn(identityCache, "getUserScopeClosure").mockResolvedValue([]);
    const req = await run(requireCandidate("view"), reqFor());
    expect(req.candidateViaGrant).toBe(false);
  });

  it("passes a colleague holding a live view grant for THIS candidate, read-only", async () => {
    jest.spyOn(identityCache, "getGrants").mockResolvedValue([]);
    jest.spyOn(identityCache, "getUserScopeClosure").mockResolvedValue([]);
    const live = jest.spyOn(repo, "liveGrant").mockResolvedValue({ expires_at: new Date() });
    const req = await run(requireCandidate("view"), reqFor());
    expect(live).toHaveBeenCalledWith(client, A, "u1");
    expect(req.candidateViaGrant).toBe(true);
    expect(req.scope_ids).toBeNull();
  });

  it("refuses someone with neither", async () => {
    jest.spyOn(identityCache, "getGrants").mockResolvedValue([]);
    jest.spyOn(identityCache, "getUserScopeClosure").mockResolvedValue([]);
    jest.spyOn(repo, "liveGrant").mockResolvedValue(null);
    await expect(run(requireCandidate("view"), reqFor())).rejects.toMatchObject({ code: "PERMISSION_DENIED", status: 403 });
  });

  it("never lets a view grant write", async () => {
    jest.spyOn(identityCache, "getGrants").mockResolvedValue([]);
    jest.spyOn(identityCache, "getUserScopeClosure").mockResolvedValue([]);
    const live = jest.spyOn(repo, "liveGrant").mockResolvedValue({ expires_at: new Date() });
    await expect(run(requireCandidate("edit"), reqFor())).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(live).not.toHaveBeenCalled();
  });
});

/* ── 4. templates ────────────────────────────────────────────────────────── */

describe("recruitment templates", () => {
  const applicant = { full_name: "<img src=x onerror=alert(1)> Nguema", vacancy_title: "Customs & Freight" };

  it("escapes what the candidate typed and leaves no braces behind", () => {
    const values = templates.fieldValues({ applicant, company: "Acme", sender: "Ada", lang: "en", timeZone: "Africa/Douala" });
    const body = templates.fill("<p>Dear {{first_name}}, {{role}} at {{company}} {{nonsense}}</p>", values);
    expect(body).not.toContain("<img");
    expect(body).toContain("&lt;img");
    expect(body).toContain("Customs &amp; Freight");
    expect(body).not.toMatch(/\{\{|\}\}/);
  });

  it("writes subjects as plain text", () => {
    const values = templates.fieldValues({ applicant, company: "Acme", sender: "Ada", lang: "en", timeZone: "UTC" });
    expect(templates.fill("Your application for {{role}}", values, { plain: true })).toBe("Your application for Customs & Freight");
  });

  it("renders interview dates day-first in both languages, in the tenant's zone", () => {
    const interview = { starts_at: "2026-07-03T08:30:00Z", format: "IN_PERSON", location: "Head office" };
    const en = templates.fieldValues({ applicant, interview, lang: "en", timeZone: "Africa/Douala" });
    const fr = templates.fieldValues({ applicant, interview, lang: "fr", timeZone: "Africa/Douala" });
    expect(en.interview_date).toBe("03/07/2026");
    expect(fr.interview_date).toBe("03/07/2026");
    expect(en.interview_time).toBe("09:30");
  });

  it("a tenant's own wording wins, and a missing row falls back to the default", () => {
    const own = [{ template_key: "rejection", language: "fr", subject: "S", body_html: "<p>B</p>" }];
    expect(templates.resolve(own, "rejection", "fr")).toMatchObject({ subject: "S", customised: true });
    expect(templates.resolve(own, "rejection", "en")).toMatchObject({ customised: false });
  });

  /* B-10 (demo of 03/12/2026): the Interview Invitation opened from the
     candidate's Mail tab came out as a skeleton. The tab names no interview,
     the server looked none up, and the template's four interview fields and
     its "on {{interview_date}}" subject all filled with nothing. */
  describe("the Interview Invitation (B-10)", () => {
    const A = "12121212-1212-4121-8121-121212121212";
    const I = "34343434-3434-4343-8343-343434343434";
    const person = { applicant_id: A, full_name: "Marie Nguema", email: "marie@example.cm", vacancy_title: "Driver", vacancy_id: null };
    const booked = {
      candidate_interview_id: I, applicant_id: A, status: "SCHEDULED",
      starts_at: new Date("2026-07-03T08:30:00Z"), format: "VIDEO", meeting_url: "https://meet.example.cm/abc", location: null,
    };
    const render = (language, interviewId = null) =>
      service.renderTemplate(client, { id: A, key: "interview_invite", language, interviewId, actor, timeZone: "Africa/Douala" });
    const textOf = (html) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

    beforeEach(() => {
      jest.spyOn(repo, "get").mockResolvedValue(person);
      jest.spyOn(repo, "listTemplates").mockResolvedValue([]);
      jest.spyOn(repo, "companyName").mockResolvedValue("SmartLS");
    });

    it.each(["en", "fr"])("with nothing booked, says what happens next and leaves no hole (%s)", async (lang) => {
      jest.spyOn(repo, "nextInterview").mockResolvedValue(null);
      const out = await render(lang);
      expect(out.subject).toBe(lang === "fr" ? "Entretien pour le poste de Driver" : "Interview for Driver");
      const text = textOf(out.body_html);
      expect(text).toContain(lang === "fr" ? "Bonjour Marie," : "Dear Marie,");
      expect(text).toContain(lang === "fr" ? "Nous vous contacterons prochainement pour convenir d'une date" : "We will contact you shortly to agree a date and time.");
      expect(text).toContain("Ada Recruiter");
      // No label followed by nothing, and no list at all.
      expect(out.body_html).not.toMatch(/<\/strong>\s*<\/li>/);
      expect(out.body_html).not.toContain("<ul>");
      expect(out.body_html).not.toMatch(/\{\{|\}\}/);
      expect(out.interview_id).toBeNull();
    });

    it("from the Mail tab, fills from the next booked interview, day-first, with its link", async () => {
      const next = jest.spyOn(repo, "nextInterview").mockResolvedValue(booked);
      const out = await render("en");
      expect(next).toHaveBeenCalledWith(client, A);
      const text = textOf(out.body_html);
      expect(text).toContain("Date: 03/07/2026");
      expect(text).toContain("Time: 09:30");
      expect(text).toContain("Format: Video call");
      expect(out.body_html).toContain('<a href="https://meet.example.cm/abc">');
      expect(text).toContain("Please reply to this email to confirm that the time suits you");
      expect(out.interview_id).toBe(I);
    });

    it("in French, reads as French with the same day-first date", async () => {
      jest.spyOn(repo, "getInterview").mockResolvedValue({ ...booked, format: "IN_PERSON", meeting_url: null, location: "Siège, 2e étage" });
      const out = await render("fr", I);
      const text = textOf(out.body_html);
      expect(text).toContain("Date : 03/07/2026");
      expect(text).toContain("Heure : 09:30");
      expect(text).toContain("Format : En présentiel");
      expect(text).toContain("Lieu : Siège, 2e étage");
      expect(text).toContain("Merci de répondre à ce message pour confirmer que l'horaire vous convient");
    });

    it("the interview the caller named wins over the next booked one", async () => {
      const get = jest.spyOn(repo, "getInterview").mockResolvedValue(booked);
      const next = jest.spyOn(repo, "nextInterview").mockResolvedValue(null);
      await render("en", I);
      expect(get).toHaveBeenCalledWith(client, A, I);
      expect(next).not.toHaveBeenCalled();
    });

    it("no other template looks an interview up or claims one", async () => {
      const next = jest.spyOn(repo, "nextInterview").mockResolvedValue(booked);
      jest.spyOn(repo, "getInterview").mockResolvedValue(booked);
      const out = await service.renderTemplate(client, { id: A, key: "offer", language: "en", interviewId: I, actor, timeZone: "UTC" });
      expect(next).not.toHaveBeenCalled();
      expect(out.interview_id).toBeNull();
    });

    it("a tenant template naming the fields one by one reads 'to be confirmed', never a blank", () => {
      const en = templates.fieldValues({ applicant: person, lang: "en", timeZone: "UTC" });
      const fr = templates.fieldValues({ applicant: person, lang: "fr", timeZone: "UTC" });
      for (const k of ["interview_date", "interview_time", "interview_format", "interview_location"]) {
        expect(en[k]).toBe("to be confirmed");
        expect(fr[k]).toBe("à confirmer");
      }
    });

    it("a tenant's saved wording keeps the details out of a paragraph, so no blank lines appear around them", async () => {
      // Saving in the template editor wraps a field on its own line in <p>.
      jest.spyOn(repo, "listTemplates").mockResolvedValue([{
        template_key: "interview_invite", language: "en", subject: "Interview: {{role}}",
        body_html: "<p>Dear {{first_name}},</p><p>{{interview_details}}</p><p>Kind regards,<br>{{sender_name}}</p>",
      }]);
      jest.spyOn(repo, "nextInterview").mockResolvedValue(booked);
      const out = await render("en");
      expect(out.body_html).not.toMatch(/<p>\s*<ul>/);
      expect(out.body_html).toMatch(/<p>Dear Marie,<\/p><ul>/);
      expect(out.body_html).toContain("Date:</strong> 03/07/2026");
      expect(out.subject).toBe("Interview: Driver");
    });

    it("offers the details field to the template editor", () => {
      expect(templates.FIELDS.map((f) => f.key)).toContain("interview_details");
    });

    it("the details it writes carry no em dash, booked or not, in either language", () => {
      for (const lang of ["en", "fr"]) {
        for (const interview of [null, { ...booked, format: "PHONE", meeting_url: null }, { ...booked, meeting_url: null }]) {
          const v = templates.fieldValues({ applicant: person, interview, lang, timeZone: "UTC" });
          expect(`${v.interview_details}${v.interview_location}`).not.toMatch(/—|--/);
          expect(v.interview_location).not.toBe("");
        }
      }
    });
  });

  it("ships every template in both languages with no em dash", () => {
    for (const key of templates.KEYS) {
      for (const lang of ["en", "fr"]) {
        const t = templates.DEFAULTS[key][lang];
        expect(t.subject).toBeTruthy();
        expect(`${t.subject}${t.body}`).not.toMatch(/—|--/);
      }
    }
  });
});

/* ── 5. document requests ────────────────────────────────────────────────── */

describe("document requests", () => {
  const A = "77777777-7777-4777-8777-777777777777";

  it("stores only the token's hash and returns the link once", async () => {
    jest.spyOn(repo, "get").mockResolvedValue({ applicant_id: A, full_name: "M" });
    const insert = jest.spyOn(repo, "insertRequest").mockImplementation(async (_c, row) => ({ candidate_document_request_id: "r1", ...row }));
    jest.spyOn(repo, "insertRequestItem").mockImplementation(async (_c, row) => row);
    const link = require("../../src/modules/hr/careers/careers.link");
    jest.spyOn(link, "careersBase").mockResolvedValue("https://jobs.example.cm");
    const out = await service.createRequest(client, { id: A, input: { items: ["Diploma", "ID"], due_on: "2026-12-20" }, actor });
    const token = decodeURIComponent(out.upload_url.split("/").pop());
    expect(out.upload_url).toMatch(/^https:\/\/jobs\.example\.cm\/careers\/documents\//);
    expect(insert.mock.calls[0][1].token_hash).toBe(service.hashToken(token));
    expect(JSON.stringify(insert.mock.calls[0][1])).not.toContain(token);
    expect(out.token_hash).toBeUndefined();
    // A week past the due date, then it stops working.
    expect(new Date(insert.mock.calls[0][1].expires_at).toISOString().slice(0, 10)).toBe("2026-12-27");
  });

  it("answers an unknown token with nothing at all", async () => {
    jest.spyOn(repo, "requestByTokenHash").mockResolvedValue(null);
    expect(await service.publicRequest(client, "made-up")).toBeNull();
  });

  it("tells the recruiter when the LAST item arrives, and not before", async () => {
    const request = { candidate_document_request_id: "r1", applicant_id: A, full_name: "Marie", created_by: "u-rec" };
    jest.spyOn(repo, "requestByTokenHash").mockResolvedValue(request);
    const items = [
      { candidate_document_request_item_id: "i1", label: "Diploma", received_at: null },
      { candidate_document_request_item_id: "i2", label: "ID", received_at: null },
    ];
    jest.spyOn(repo, "requestItems").mockImplementation(async () => items.map((i) => ({ ...i })));
    jest.spyOn(repo, "markItemReceived").mockImplementation(async (_c, itemId) => {
      items.find((i) => i.candidate_document_request_item_id === itemId).received_at = new Date();
    });
    jest.spyOn(repo, "insertDocument").mockImplementation(async (_c, row) => ({ candidate_document_id: `d-${row.request_item_id}`, ...row }));
    const vault = require("../../src/modules/vault/document_vault/document_vault.service");
    const created = jest.spyOn(vault, "createDocument").mockResolvedValue({ doc_id: "v" });
    const complete = jest.spyOn(repo, "completeRequest").mockResolvedValue({});
    const notify = jest.fn();

    const first = await service.receiveUpload(client, { token: "t", itemId: "i1", dataUrl: "data:application/pdf;base64,AA==", filename: "d.pdf", notify });
    expect(first).toEqual({ received: true, complete: false });
    expect(notify).not.toHaveBeenCalled();
    // A file from the candidate is real bytes nobody on staff has checked yet.
    expect(created.mock.calls[0][1]).toMatchObject({ status: "PENDING", sniff: true });

    const second = await service.receiveUpload(client, { token: "t", itemId: "i2", dataUrl: "data:application/pdf;base64,AA==", filename: "id.pdf", notify });
    expect(second).toEqual({ received: true, complete: true });
    expect(complete).toHaveBeenCalledWith(client, "r1");
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-rec", url: `/hr/candidates/${A}?tab=documents` }));
  });

  it("refuses an item that is not on this request", async () => {
    jest.spyOn(repo, "requestByTokenHash").mockResolvedValue({ candidate_document_request_id: "r1", applicant_id: A });
    jest.spyOn(repo, "requestItems").mockResolvedValue([{ candidate_document_request_item_id: "i1", label: "x" }]);
    expect(await service.receiveUpload(client, { token: "t", itemId: "other", dataUrl: "x" })).toBeNull();
  });
});

/* ── bulk moves ──────────────────────────────────────────────────────────── */

describe("bulk stage moves", () => {
  it("refuse HIRED: hiring needs a start date and one named person", async () => {
    await expect(service.bulkStatus(client, { ids: ["a"], status: "HIRED", actor })).rejects.toMatchObject({ status: 422 });
  });

  it("count a failure instead of abandoning the rest", async () => {
    jest.spyOn(repo, "get").mockImplementation(async (_c, id) => ({ applicant_id: id, vacancy_id: "v", status: "APPLIED" }));
    jest.spyOn(vacancyService, "setApplicantStatus").mockImplementation(async (_c, { applicantId }) => {
      if (applicantId === "b") throw new Error("moved by someone else");
      return {};
    });
    expect(await service.bulkStatus(client, { ids: ["a", "b", "c"], status: "REJECTED", actor })).toEqual({ moved: 2, hired: 0, failed: ["b"] });
  });
});

/* ── REC-03: an interview moves the candidate to Interviewed ────────────── */

describe("an interview moves the candidate to Interviewed (REC-03)", () => {
  const activity = require("../../src/modules/hr/candidate/candidate.activity");
  const A = "33333333-3333-4333-8333-333333333333";
  const I = "44444444-4444-4444-8444-444444444444";
  const applicant = (over = {}) => ({ applicant_id: A, vacancy_id: "v", full_name: "Ngo Bassa", status: "APPLIED", ...over });
  let move;
  beforeEach(() => {
    jest.spyOn(activity, "log").mockResolvedValue(null);
    move = jest.spyOn(vacancyService, "setApplicantStatus").mockResolvedValue({});
  });

  it("moves Applied, Shortlisted and a Talent Pool candidate with a vacancy, forwards only", () => {
    expect(service.movesToInterviewed(applicant({ status: "APPLIED" }))).toBe(true);
    expect(service.movesToInterviewed(applicant({ status: "SHORTLISTED" }))).toBe(true);
    expect(service.movesToInterviewed(applicant({ status: "TALENT_POOL" }))).toBe(true);
    expect(service.movesToInterviewed(applicant({ status: "TALENT_POOL", vacancy_id: null }))).toBe(false);
    for (const status of ["INTERVIEWED", "HIRED", "REJECTED"]) {
      expect(service.movesToInterviewed(applicant({ status }))).toBe(false);
    }
  });

  it("booking an interview leaves the stage alone: they have not been interviewed yet (HIR-46)", async () => {
    jest.spyOn(repo, "get").mockResolvedValue(applicant());
    jest.spyOn(repo, "insertInterview").mockResolvedValue({ candidate_interview_id: I, starts_at: new Date(), format: "PHONE", panel_user_ids: [] });
    await service.scheduleInterview(client, { id: A, input: { starts_at: "2026-12-20T09:00:00Z", format: "PHONE" }, actor });
    expect(move).not.toHaveBeenCalled();
  });

  it("an interview held never moves a Rejected or Hired candidate back", async () => {
    jest.spyOn(repo, "getInterview").mockResolvedValue({ candidate_interview_id: I, status: "SCHEDULED" });
    jest.spyOn(repo, "updateInterview").mockImplementation(async (_c, _id, out) => ({ candidate_interview_id: I, ...out }));
    for (const status of ["REJECTED", "HIRED", "INTERVIEWED"]) {
      jest.spyOn(repo, "get").mockResolvedValue(applicant({ status }));
      await service.updateInterview(client, { id: A, interviewId: I, patch: { status: "DONE" }, actor });
    }
    expect(move).not.toHaveBeenCalled();
  });

  it("marking an interview held moves the candidate; cancelling one does not", async () => {
    jest.spyOn(repo, "get").mockResolvedValue(applicant({ status: "SHORTLISTED" }));
    jest.spyOn(repo, "getInterview").mockResolvedValue({ candidate_interview_id: I, status: "SCHEDULED" });
    jest.spyOn(repo, "updateInterview").mockImplementation(async (_c, _id, out) => ({ candidate_interview_id: I, ...out }));
    await service.updateInterview(client, { id: A, interviewId: I, patch: { status: "CANCELLED" }, actor });
    expect(move).not.toHaveBeenCalled();
    await service.updateInterview(client, { id: A, interviewId: I, patch: { status: "DONE" }, actor });
    expect(move).toHaveBeenCalledWith(client, expect.objectContaining({ status: "INTERVIEWED", reason: "interview held" }));
  });

  it("a verdict counts, a note with no verdict does not, nor a verdict on a cancelled interview", async () => {
    jest.spyOn(repo, "get").mockResolvedValue(applicant());
    const getInterview = jest.spyOn(repo, "getInterview").mockResolvedValue({ candidate_interview_id: I, status: "SCHEDULED" });
    const upsert = jest.spyOn(repo, "upsertFeedback");
    upsert.mockResolvedValueOnce({ verdict: null, rating: 4 });
    await service.saveFeedback(client, { id: A, interviewId: I, input: { rating: 4 }, actor });
    expect(move).not.toHaveBeenCalled();
    getInterview.mockResolvedValueOnce({ candidate_interview_id: I, status: "CANCELLED" });
    upsert.mockResolvedValueOnce({ verdict: "HIRE", rating: null });
    await service.saveFeedback(client, { id: A, interviewId: I, input: { verdict: "HIRE" }, actor });
    expect(move).not.toHaveBeenCalled();
    upsert.mockResolvedValueOnce({ verdict: "HIRE", rating: null });
    await service.saveFeedback(client, { id: A, interviewId: I, input: { verdict: "HIRE" }, actor });
    expect(move).toHaveBeenCalledWith(client, expect.objectContaining({ status: "INTERVIEWED", reason: "interview feedback" }));
  });
});

/* ── 6. the real sanitisers, outside jest ────────────────────────────────── */

describe("sanitisers (real sanitize-html, in a Node child process)", () => {
  const run = (code) =>
    execFileSync(process.execPath, ["-e", code], { cwd: path.join(__dirname, "..", ".."), encoding: "utf8" });

  it("a note keeps structure and loses script, handlers and styles", () => {
    const out = run(`
      const s = require("./src/modules/hr/candidate/candidate.service");
      process.stdout.write(s.clean('<p onclick="x()" style="color:red">Hi <strong>there</strong></p><script>alert(1)</script><a href="javascript:alert(1)">x</a><ul><li>a</li></ul>'));
    `);
    expect(out).toContain("<strong>there</strong>");
    expect(out).toContain("<li>a</li>");
    expect(out).not.toMatch(/script|onclick|style=|javascript:/i);
  });

  it("a Word preview allows only inline images and safe links", () => {
    const out = run(`
      const sanitize = require("sanitize-html");
      const { SANITIZE } = require("./src/modules/hr/candidate/candidate.preview");
      process.stdout.write(sanitize('<h2>CV</h2><img src="https://tracker.example/p.png"><img src="data:image/png;base64,AA=="><a href="https://x.cm">x</a><iframe src="https://e"></iframe>', SANITIZE));
    `);
    expect(out).toContain("<h2>CV</h2>");
    expect(out).toContain('src="data:image/png;base64,AA=="');
    expect(out).not.toContain("tracker.example");
    expect(out).not.toContain("iframe");
    expect(out).toContain('rel="noopener noreferrer"');
  });
});
