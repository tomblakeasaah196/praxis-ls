/**
 * Use as Avatar (owner, 17/12/2026): the Passport photograph on a person's
 * staff file becomes their HR photo in one click, and every screen shows a
 * person with ONE rule: their own picture first, the HR photo when they have
 * none (so removing their own brings the HR photo back, not initials).
 */
"use strict";

jest.mock("../../src/modules/master/employees/employees.repo");
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
}));
jest.mock("../../src/shared/cache/identity-cache", () => ({
  invalidateUser: jest.fn(async () => {}),
}));
jest.mock("../../src/services/image-pipeline.service", () => ({
  storeImage: jest.fn(async (_file, { key }) => ({ key, public_url: "/media/" + key })),
}));
jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => {
  const actual = jest.requireActual("../../src/modules/vault/document_vault/document_vault.service");
  return { sniffContentType: actual.sniffContentType, fetchBytes: jest.fn() };
});

const repo = require("../../src/modules/master/employees/employees.repo");
const vault = require("../../src/modules/vault/document_vault/document_vault.service");
const pipeline = require("../../src/services/image-pipeline.service");
const identityCache = require("../../src/shared/cache/identity-cache");
const { audit } = require("../../src/shared/events/emit");
const avatar = require("../../src/modules/master/employees/employees.avatar");
const shown = require("../../src/shared/people/shown-avatar");

const EMP = "11111111-1111-4111-8111-111111111111";
const DOC = "22222222-2222-4222-8222-222222222222";
const VAULT = "33333333-3333-4333-8333-333333333333";
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const pdfWith = (body) => Buffer.concat([Buffer.from("%PDF-1.4\n"), body, Buffer.from("\n%%EOF")]);
const PDF_WITH_PHOTO = pdfWith(Buffer.concat([
  Buffer.from("1 0 obj\n<< /Type /XObject /Subtype /Image /Filter /DCTDecode /Length 10 >>\nstream\n"),
  JPEG,
  Buffer.from("\nendstream\nendobj"),
]));
const PDF_TEXT_ONLY = pdfWith(Buffer.from("1 0 obj\n<< /Length 5 >>\nstream\nBT ET\nendstream\nendobj"));

const photo = (over) => ({
  document_id: DOC, employee_id: EMP, document_type_code: "EMP_PHOTO", vault_id: VAULT,
  is_active: true, verification_status: "PENDING", source: "HR", ...over,
});
const client = { query: jest.fn(async () => ({ rows: [{ db: "tenant_acme" }] })) };

beforeEach(() => {
  jest.clearAllMocks();
  repo.getBare.mockResolvedValue({ employee_id: EMP, avatar_ref: null });
  repo.getDocumentWithType.mockResolvedValue(photo());
  repo.update.mockImplementation(async (_c, _id, f) => ({ employee_id: EMP, ...f }));
  repo.loginsOf.mockResolvedValue([{ user_id: "u-1", avatar_ref: null }]);
  vault.fetchBytes.mockResolvedValue({ doc: { doc_id: VAULT }, buffer: JPEG });
});

describe("which photo a person is shown with", () => {
  test("inside Praxis: their own picture first, then the HR photo", () => {
    expect(shown.shownAvatar("u", "e")).toBe("COALESCE(u.avatar_ref, e.avatar_ref)");
    expect(shown.pickShown({ own: "/own.jpg", hr: "/hr.jpg" })).toBe("/own.jpg");
    expect(shown.pickShown({ own: null, hr: "/hr.jpg" })).toBe("/hr.jpg");
    expect(shown.pickShown({})).toBeNull();
  });

  test("a login-only query reaches the HR photo through the login's employee", () => {
    expect(shown.shownAvatarOfUser("u")).toBe(
      "COALESCE(u.avatar_ref, (SELECT ea.avatar_ref FROM staff_seen ea WHERE ea.employee_id = u.employee_id))",
    );
  });

  test("outside the company (the website byline) the HR photo comes first", () => {
    expect(shown.officialAvatar("u", "e")).toBe("COALESCE(e.avatar_ref, u.avatar_ref)");
  });

  test("an alias that is not a plain name is refused, never spliced into SQL", () => {
    expect(() => shown.shownAvatar("u; DROP TABLE x", "e")).toThrow(/not a SQL alias/);
  });
});

describe("which staff documents can become the avatar", () => {
  test("a Passport photograph HR filed with its scan", () => {
    expect(avatar.usable(photo())).toBe(true);
    expect(avatar.usable(photo({ verification_status: "VERIFIED", source: "EMPLOYEE" }))).toBe(true);
  });

  test("not another document type, nor one without a scan", () => {
    expect(avatar.usable(photo({ document_type_code: "EMP_ID_CARD" }))).toBe(false);
    expect(avatar.usable(photo({ vault_id: null }))).toBe(false);
  });

  test("not one HR turned down, one that lapsed, or one the person sent that waits for HR's check", () => {
    expect(avatar.usable(photo({ verification_status: "REJECTED" }))).toBe(false);
    expect(avatar.usable(photo({ verification_status: "EXPIRED" }))).toBe(false);
    expect(avatar.usable(photo({ source: "EMPLOYEE", verification_status: "PENDING" }))).toBe(false);
  });
});

describe("the picture inside the stored file", () => {
  test("an image file is used as it is", () => {
    expect(avatar.pictureFrom(JPEG)).toMatchObject({ mimetype: "image/jpeg", ext: "jpg" });
    expect(avatar.pictureFrom(PNG)).toMatchObject({ mimetype: "image/png", ext: "png" });
  });

  test("a scanned PDF gives up the photo it carries", () => {
    const p = avatar.pictureFrom(PDF_WITH_PHOTO);
    expect(p.mimetype).toBe("image/jpeg");
    // The JPEG stream verbatim (a decoder ignores the line end before endstream).
    expect(p.buffer.subarray(0, JPEG.length).equals(JPEG)).toBe(true);
  });

  test("a PDF with no photo inside is refused in words HR can act on", () => {
    expect(() => avatar.pictureFrom(PDF_TEXT_ONLY)).toThrow(/PDF with no photo/);
    try { avatar.pictureFrom(PDF_TEXT_ONLY); } catch (e) { expect(e.code).toBe("PHOTO_PDF_NO_PICTURE"); }
  });

  test("anything else is refused", () => {
    expect(() => avatar.pictureFrom(Buffer.from("PK\u0003\u0004 a word file"))).toThrow(/not a picture file/);
  });
});

describe("Use as Avatar", () => {
  test("crops the scan through the image pipeline into the HR photo, and audits it", async () => {
    const out = await avatar.useAsAvatar(client, { employeeId: EMP, documentId: DOC, slug: "acme", actor: { user_id: "hr-1" } });

    const [file, opts] = pipeline.storeImage.mock.calls[0];
    expect(opts.profile).toBe("avatar");
    expect(file.mimetype).toBe("image/jpeg");
    // In the public avatars segment, naming the scan it came from.
    expect(opts.key).toMatch(new RegExp(`^tenant_acme/avatars/emp_${EMP}_${VAULT}_[0-9a-f]{10}\\.jpg$`));
    expect(repo.update).toHaveBeenCalledWith(client, EMP, { avatar_ref: "/media/" + opts.key });
    expect(audit).toHaveBeenCalledWith(client, expect.objectContaining({
      action: "employee.avatar_from_passport", actorUserId: "hr-1", entityRef: "employee:" + EMP,
      before: { avatar_ref: null }, after: { avatar_ref: "/media/" + opts.key, document_id: DOC },
    }));
    expect(identityCache.invalidateUser).toHaveBeenCalledWith("u-1");
    expect(out).toEqual({ employee_id: EMP, avatar_ref: "/media/" + opts.key, shown_avatar_ref: "/media/" + opts.key, has_own_picture: false });
  });

  test("never touches the person's own picture, which still shows first", async () => {
    repo.loginsOf.mockResolvedValue([{ user_id: "u-1", avatar_ref: "/media/own.jpg" }]);
    const out = await avatar.useAsAvatar(client, { employeeId: EMP, documentId: DOC, slug: "acme" });
    expect(out.has_own_picture).toBe(true);
    expect(out.shown_avatar_ref).toBe("/media/own.jpg");
    // Only the employee row is written: there is no app_user write to make.
    expect(repo.update).toHaveBeenCalledTimes(1);
  });

  test("finds the tenant's storage prefix from its database when the caller has none (the AI path)", async () => {
    await avatar.useAsAvatar(client, { employeeId: EMP, documentId: DOC });
    expect(pipeline.storeImage.mock.calls[0][1].key).toMatch(/^tenant_acme\/avatars\//);
  });

  test("refuses another person's document, another type, an unscanned or unchecked photo", async () => {
    repo.getDocumentWithType.mockResolvedValueOnce(photo({ employee_id: "someone-else" }));
    await expect(avatar.useAsAvatar(client, { employeeId: EMP, documentId: DOC, slug: "acme" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    repo.getDocumentWithType.mockResolvedValueOnce(photo({ document_type_code: "EMP_CV" }));
    await expect(avatar.useAsAvatar(client, { employeeId: EMP, documentId: DOC, slug: "acme" })).rejects.toMatchObject({ code: "NOT_A_PASSPORT_PHOTO" });
    repo.getDocumentWithType.mockResolvedValueOnce(photo({ vault_id: null }));
    await expect(avatar.useAsAvatar(client, { employeeId: EMP, documentId: DOC, slug: "acme" })).rejects.toMatchObject({ code: "PHOTO_NOT_SCANNED" });
    repo.getDocumentWithType.mockResolvedValueOnce(photo({ source: "EMPLOYEE", verification_status: "PENDING" }));
    await expect(avatar.useAsAvatar(client, { employeeId: EMP, documentId: DOC, slug: "acme" })).rejects.toMatchObject({ code: "PHOTO_NOT_CHECKED" });
    expect(pipeline.storeImage).not.toHaveBeenCalled();
    expect(repo.update).not.toHaveBeenCalled();
  });

  test("a PDF without a photo changes nothing", async () => {
    vault.fetchBytes.mockResolvedValue({ doc: {}, buffer: PDF_TEXT_ONLY });
    await expect(avatar.useAsAvatar(client, { employeeId: EMP, documentId: DOC, slug: "acme" })).rejects.toMatchObject({ code: "PHOTO_PDF_NO_PICTURE" });
    expect(repo.update).not.toHaveBeenCalled();
  });
});

describe("the AI can do the same, through the same service", () => {
  test("a confirmed MOD-02 edit write", () => {
    const manifest = require("../../src/modules/master/employees/employees.ai");
    const w = manifest.writes.find((x) => x.key === "use_passport_photo_as_avatar");
    expect(w).toBeDefined();
    expect(w.permission).toEqual({ module: "MOD-02", action: "edit" });
    expect(w.confirm).toBe(true);
    expect(w.schema.safeParse({ employee_id: EMP, document_id: DOC }).success).toBe(true);
    expect(w.schema.safeParse({ employee_id: EMP }).success).toBe(false);
  });
});

describe("the Organisation chart follows the same rule", () => {
  test("a person with only an account photo shows it on the chart and its person card", async () => {
    const orgchart = require("../../src/modules/master/employees/employees.orgchart");
    let sql = "";
    await orgchart.cardRows({ query: async (s) => { sql = s; return { rows: [] }; } });
    expect(sql).toContain("COALESCE(au.avatar_ref, e.avatar_ref) AS avatar_ref");
    const chart = orgchart.withCards(
      { people: [{ employee_id: EMP, full_name: "A" }] },
      [{ employee_id: EMP, avatar_ref: "/media/own.jpg", user_id: "u-1" }],
    );
    expect(chart.people[0].avatar_ref).toBe("/media/own.jpg");
  });
});
