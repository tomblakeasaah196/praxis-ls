"use strict";
/**
 * THE WHOLE SIGNATURE, OUTSIDE PRAXIS (Dec 2026).
 *
 * A downloaded PNG is the card alone, so a signature pasted into Outlook lost
 * both notices. These pin the two ways out that keep them: copying the exact
 * HTML Praxis mail carries, and emailing it to the colleague it belongs to.
 */
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => {}),
  audit: jest.fn(async () => {}),
}));

const service = require("../../src/modules/mail/signature/signature.service");
const repo = require("../../src/modules/mail/signature/signature.repo");
const mailbox = require("../../src/modules/mail/mail/mailbox.service");
const outbox = require("../../src/modules/mail/mail/outbox.service");

const SIG = {
  html: '<table><tr><td><img src="https://smartls.praxisls.com/media/card.png" alt="Timothée Massomba"></td></tr>'
    + "<tr><td><strong>New domain:</strong> we have moved.</td></tr>"
    + "<tr><td><strong>CONFIDENTIALITY NOTICE:</strong> This email is confidential.</td></tr></table>",
  text: "Timothée Massomba\nNew domain: we have moved.\nCONFIDENTIALITY NOTICE: This email is confidential.",
  language: "en",
};

afterEach(() => jest.restoreAllMocks());

describe("copying the whole signature", () => {
  test("IT IS WHAT SENT MAIL CARRIES: the card image AND both notices", async () => {
    const render = jest.spyOn(service, "resolveFor").mockResolvedValue({ ...SIG, cached: true });
    const out = await service.signatureForUse({}, { userId: "u-tim", language: "fr" });
    // The HTML format, which is the one baked into mail, not the preview.
    expect(render).toHaveBeenCalledWith({}, { userId: "u-tim", language: "fr", format: "HTML" });
    expect(out.html).toContain("<img");
    expect(out.html).toContain("New domain:");
    expect(out.html).toContain("CONFIDENTIALITY NOTICE:");
  });

  test("a person with no signature (switched off, or none to draw) is a 404, not an empty paste", async () => {
    jest.spyOn(service, "resolveFor").mockResolvedValue({ html: "", text: "", disabled: true });
    await expect(service.signatureForUse({}, { userId: "u-x" })).rejects.toMatchObject({ status: 404 });
  });
});

describe("sending a colleague their signature", () => {
  function setup({ mailboxes, person } = {}) {
    jest.spyOn(repo, "loadPerson").mockResolvedValue(person || {
      employee_full_name: "Timothée Massomba",
      employee_email: "timothee.massomba@smartlsgroup.com",
      user_email: "tim@old.example",
    });
    jest.spyOn(mailbox, "listForUser").mockResolvedValue(mailboxes || [
      { kind: "SHARED", email_connection_id: "c-info", email_address: "info@smartlsgroup.com" },
      { kind: "PERSONAL", email_connection_id: "c-me", email_address: "jbs@smartlsgroup.com" },
    ]);
    jest.spyOn(service, "signatureForUse").mockResolvedValue(SIG);
    return jest.spyOn(outbox, "send").mockResolvedValue({ email_send_queue_id: "q1", undo_seconds: 5 });
  }

  test("FROM YOUR OWN MAILBOX TO THEIRS, WITH NO SIGNATURE OF YOURS UNDER THEIRS", async () => {
    const send = setup();
    const out = await service.sendSignatureTo({}, { userId: "u-tim", language: "en" }, { user_id: "u-me" });
    const [, actor, input] = send.mock.calls[0];
    expect(actor).toEqual({ user_id: "u-me" });
    expect(input.connectionId).toBe("c-me");
    expect(input.to).toEqual(["timothee.massomba@smartlsgroup.com"]);
    expect(input.no_signature).toBe(true);
    expect(out).toMatchObject({ to: "timothee.massomba@smartlsgroup.com", from: "jbs@smartlsgroup.com" });
  });

  test("the email is their whole signature, between two rules, under three short steps", async () => {
    const send = setup();
    await service.sendSignatureTo({}, { userId: "u-tim", language: "en" }, { user_id: "u-me" });
    const { subject, html, text } = send.mock.calls[0][2];
    expect(subject).toBe("Your email signature");
    expect(html).toContain("Hello Timothée,");
    expect(html.match(/<li>/g)).toHaveLength(3);
    expect(html.match(/<hr /g)).toHaveLength(2);
    expect(html).toContain(SIG.html);
    expect(text).toContain("CONFIDENTIALITY NOTICE:");
  });

  test("in French when the signature is French", async () => {
    const send = setup();
    service.signatureForUse.mockResolvedValue({ ...SIG, language: "fr" });
    await service.sendSignatureTo({}, { userId: "u-tim", language: "fr" }, { user_id: "u-me" });
    const { subject, html } = send.mock.calls[0][2];
    expect(subject).toBe("Votre signature e-mail");
    expect(html).toContain("Bonjour Timothée,");
  });

  test("no mailbox of your own: it says how to fix that, and sends nothing", async () => {
    const send = setup({ mailboxes: [{ kind: "SHARED", email_connection_id: "c-info" }] });
    await expect(service.sendSignatureTo({}, { userId: "u-tim" }, { user_id: "u-me" }))
      .rejects.toMatchObject({ status: 422, code: "NO_MAILBOX" });
    expect(send).not.toHaveBeenCalled();
  });

  test("a colleague with no address at all is refused before anything is rendered", async () => {
    const send = setup({ person: { employee_full_name: "No Mail" } });
    await expect(service.sendSignatureTo({}, { userId: "u-x" }, { user_id: "u-me" }))
      .rejects.toMatchObject({ status: 404 });
    expect(service.signatureForUse).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});
