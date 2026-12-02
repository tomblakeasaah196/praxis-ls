/**
 * An emptied field on an EDIT form CLEARS the stored value.
 *
 * Three edit surfaces turned a blank into an absent key, and an absent key is
 * "leave it alone" to each of these APIs, so the old value came back on the
 * next open. Each validator also refused `null`, so the form could not ask for
 * a clear even if it tried:
 *
 *   · System Email (PUT /smartcomm/config/email): the SMTP user, host and port;
 *   · a mailbox's settings (PATCH /mail/connections/:id): the display name;
 *   · a platform AI vendor (PUT /api/platform/ai-vendors/:vendor): the model
 *     and the endpoint.
 */
"use strict";

jest.mock("../../src/shared/config/settings", () => ({ getSetting: jest.fn() }));
jest.mock("../../src/modules/security/setting/setting.service", () => ({
  SECRET_SECTION: "integration_secret",
  put: jest.fn(async () => ({})),
  readSecret: jest.fn(async () => null),
}));

const { getSetting } = require("../../src/shared/config/settings");
const settings = require("../../src/modules/security/setting/setting.service");
const smartcomm = require("../../src/modules/smartcomm/smartcomm.validator");
const cfg = require("../../src/modules/smartcomm/smartcomm.config.service");
const mail = require("../../src/modules/mail/mail/mail.validator");
const platform = require("../../src/modules/platform/platform.validator");

beforeEach(() => jest.clearAllMocks());

describe("System Email: the SMTP settings can be cleared", () => {
  const schema = smartcomm.schemas.emailConfig;

  test.each(["smtp_host", "smtp_port", "smtp_user", "from", "reply_to"])(
    "%s accepts null",
    (field) => {
      const p = schema.safeParse({ [field]: null });
      expect(p.success).toBe(true);
      expect(p.data[field]).toBeNull();
    },
  );

  test("the password is write-only: null is still refused, blank means keep", () => {
    expect(schema.safeParse({ smtp_pass: null }).success).toBe(false);
  });

  test("null removes the tenant's value; absent leaves it; a value replaces it", async () => {
    getSetting.mockResolvedValue({
      smtp_host: "mail.old.cm",
      smtp_port: 465,
      smtp_user: "old-user",
      from: "ops@old.cm",
    });
    await cfg.setEmail({}, { smtp_user: null, smtp_port: null, smtp_host: "smtp.new.cm" });
    const write = settings.put.mock.calls.find(([, a]) => a.section === "email");
    expect(write[1].value).toEqual({ smtp_host: "smtp.new.cm", from: "ops@old.cm" });
  });
});

describe("mailbox settings: the display name can be cleared", () => {
  test("null is accepted", () => {
    const p = mail.schemas.connectPatch.safeParse({ display_name: null });
    expect(p.success).toBe(true);
    expect(p.data.display_name).toBeNull();
  });

  test("the hosts still cannot be blanked", () => {
    expect(mail.schemas.connectPatch.safeParse({ imap_host: null }).success).toBe(false);
  });
});

describe("platform AI vendor: the model and the endpoint can be cleared", () => {
  test.each(["current_model", "endpoint_url", "default_model", "display_name"])(
    "%s accepts null",
    (field) => {
      const p = platform.schemas.aiVendorSet.safeParse({ [field]: null });
      expect(p.success).toBe(true);
      expect(p.data[field]).toBeNull();
    },
  );

  test("the key still cannot be sent as null", () => {
    expect(platform.schemas.aiVendorSet.safeParse({ api_key: null }).success).toBe(false);
  });
});
