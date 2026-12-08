/**
 * "A task you follow moved": the alert names the two columns as the board does.
 *
 * Found filming My Workspace part 2: the Notifications list read "File the
 * November customs declarations: TO_DO → DONE", the stored codes, on the page
 * every employee opens. The bell, the Notifications page and Today's alerts all
 * print the body as sent, so the words have to be right where it is written.
 */
"use strict";

const mockNotify = jest.fn(async (_client, n) => n);
jest.mock("../../src/modules/notification/notification.service", () => ({ notify: (...a) => mockNotify(...a) }));

const service = require("../../src/modules/dashboard/workspace/tasks.service");

const ME = "11111111-1111-1111-1111-111111111111";
const WATCHER = "22222222-2222-2222-2222-222222222222";

describe("notifyStatusWatchers", () => {
  beforeEach(() => mockNotify.mockClear());

  it("names the statuses in words, never the stored codes", async () => {
    const task = { task_id: "t-1", title: "File the November customs declarations", created_by: ME };
    await service.notifyStatusWatchers({}, { user: { user_id: ME } }, task, [{ user_id: WATCHER }], { from: "TO_DO", to: "IN_REVIEW" });
    expect(mockNotify).toHaveBeenCalledTimes(1);
    const sent = mockNotify.mock.calls[0][1];
    expect(sent.userId).toBe(WATCHER);
    expect(sent.body).toBe("File the November customs declarations: To Do → In Review");
    expect(sent.body).not.toMatch(/[A-Z]+_[A-Z]+/);
  });

  it("reads every status a task can be in", async () => {
    const task = { task_id: "t-2", title: "Chase the BL", created_by: ME };
    for (const [from, to, words] of [["IN_PROGRESS", "DONE", "In Progress → Done"], ["DONE", "CANCELLED", "Done → Cancelled"]]) {
      mockNotify.mockClear();
      await service.notifyStatusWatchers({}, { user: { user_id: ME } }, task, [{ user_id: WATCHER }], { from, to });
      expect(mockNotify.mock.calls[0][1].body).toBe(`Chase the BL: ${words}`);
    }
  });
});
