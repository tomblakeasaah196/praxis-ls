"use strict";
// Email fan-out in the canonical notify() producer (doc/PLAN §4). Repo + email
// transport are mocked so we prove: security emails unconditionally, non-security
// email is opt-in (default OFF), in-app is unaffected by email outcome, and a
// send failure is swallowed (best-effort).

jest.mock("../../src/modules/notification/notification.repo");
jest.mock("../../src/services/email.service", () => ({
  send: jest.fn().mockResolvedValue({}),
}));

const repo = require("../../src/modules/notification/notification.repo");
const email = require("../../src/services/email.service");
const svc = require("../../src/modules/notification/notification.service");

const client = {
  query: jest.fn().mockResolvedValue({
    rows: [{ email: "user@acme.com", full_name: "Ada" }],
  }),
};

beforeEach(() => {
  repo.insertForUser.mockReset().mockResolvedValue({ notification_id: "n-1" });
  repo.isChannelEnabled.mockReset();
  // The recipient's address now arrives with the delivery plan, resolved by
  // `activeEmailsFor` in ONE query for the whole fan-out, instead of a
  // per-recipient `SELECT ... FROM app_user` inside the send loop — which is
  // the round-trip PERF S5 removed and which the delivery rework must not
  // reintroduce. The contract these tests assert is unchanged; only where the
  // address is read from has moved.
  repo.activeEmailsFor
    .mockReset()
    .mockResolvedValue(new Map([["u", { user_id: "u", email: "user@acme.com", full_name: "Ada" }]]));
  repo.unreadCount.mockReset().mockResolvedValue(0);
  email.send.mockReset().mockResolvedValue({});
  client.query.mockClear();
});

test("security notification emails unconditionally (no EMAIL pref check)", async () => {
  await svc.notify(client, {
    userId: "u",
    eventTypeKey: "auth.password_reset_completed",
    title: "Password changed",
    body: "x",
  });
  expect(email.send).toHaveBeenCalledTimes(1);
  expect(email.send.mock.calls[0][1]).toMatchObject({
    to: "user@acme.com",
    purpose: "NOTIFICATIONS",
  });
  // EMAIL preference must NOT be consulted for security.
  const emailChecks = repo.isChannelEnabled.mock.calls.filter(
    (c) => c[2] === "EMAIL",
  );
  expect(emailChecks).toHaveLength(0);
});

test("non-security email is opt-in: default OFF suppresses the send", async () => {
  repo.isChannelEnabled.mockImplementation(
    async (_c, _u, ch) => ch === "IN_APP",
  ); // in-app on, email off
  await svc.notify(client, {
    userId: "u",
    eventTypeKey: "invoice.posted",
    title: "Invoice",
  });
  expect(email.send).not.toHaveBeenCalled();
  expect(repo.isChannelEnabled).toHaveBeenCalledWith(
    client,
    "u",
    "EMAIL",
    "finance",
    false,
  );
  expect(repo.insertForUser).toHaveBeenCalledTimes(1); // in-app still delivered
});

test("non-security email sends when the category is opted in", async () => {
  repo.isChannelEnabled.mockResolvedValue(true);
  await svc.notify(client, {
    userId: "u",
    eventTypeKey: "invoice.posted",
    title: "Invoice",
  });
  expect(email.send).toHaveBeenCalledTimes(1);
});

test("tasks email is opt-OUT: the category default sends without a stored row", async () => {
  // No stored EMAIL row: the mock answers with the default notify() handed it
  // for the tasks category — true. A ping, assignment or reminder therefore
  // emails a connected person who never visited Preferences.
  repo.isChannelEnabled.mockImplementation(async (_c, _u, ch) => ch !== "SMS");
  await svc.notify(client, {
    userId: "u",
    eventTypeKey: "task.pinged",
    title: "A colleague pinged you about a task",
  });
  expect(email.send).toHaveBeenCalledTimes(1);
  expect(repo.isChannelEnabled).toHaveBeenCalledWith(
    client,
    "u",
    "EMAIL",
    "tasks",
    true,
  );
});

test("email send failure is swallowed; in-app row is still returned", async () => {
  repo.isChannelEnabled.mockResolvedValue(true);
  email.send.mockRejectedValueOnce(new Error("smtp down"));
  await expect(
    svc.notify(client, {
      userId: "u",
      eventTypeKey: "invoice.posted",
      title: "Invoice",
    }),
  ).resolves.toEqual({ notification_id: "n-1" });
});

describe("the work address, not the one somebody signs in with (EML-05)", () => {
  const twoAddresses = () => repo.activeEmailsFor.mockResolvedValue(new Map([
    ["u", { user_id: "u", email: "ada@new.example", sign_in_email: "ada@old.example", full_name: "Ada" }],
  ]));

  test("an alert goes to the work address only", async () => {
    repo.isChannelEnabled.mockResolvedValue(true);
    twoAddresses();
    await svc.notify(client, { userId: "u", eventTypeKey: "invoice.posted", title: "Invoice" });
    expect(email.send.mock.calls[0][1].to).toBe("ada@new.example");
  });

  test("a notice about the account reaches the sign-in address too, so a changed staff record cannot hide it", async () => {
    twoAddresses();
    await svc.notify(client, { userId: "u", eventTypeKey: "auth.password_reset_completed", title: "Password changed" });
    expect(email.send.mock.calls[0][1].to).toEqual(["ada@new.example", "ada@old.example"]);
  });

  test("the query reads the staff record first, and the sign-in when there is none", async () => {
    const real = jest.requireActual("../../src/modules/notification/notification.repo");
    const c = { query: jest.fn().mockResolvedValue({ rows: [{ user_id: "u", email: "ada@new.example" }] }) };
    expect((await real.activeEmailsFor(c, ["u"])).get("u").email).toBe("ada@new.example");
    const sql = c.query.mock.calls[0][0];
    expect(sql).toMatch(/COALESCE\(NULLIF\(btrim\(e\.email::text\), ''\), u\.email::text\) AS email/);
    expect(sql).toMatch(/LEFT JOIN staff_seen e ON e\.employee_id = u\.employee_id AND e\.is_active/);
  });
});
