/**
 * The milestone chain re-plans when the date it is scheduled against moves.
 *
 * ── THE GAP THIS CLOSES ─────────────────────────────────────────────────────
 *
 * `milestone.recalculate` ran on ADVANCE, REOPEN and INSERT, and from a manual
 * button. Its validator has accepted a `TARGET_CHANGED` trigger since the weighted
 * engine shipped — and nothing in the codebase ever sent one. `grep TARGET_CHANGED`
 * returned exactly one line: the enum that declares it.
 *
 * So setting or correcting a file's promised delivery date left every downstream
 * stage on dates computed from the old target, and the only way to make the chain
 * agree with the file was for somebody to notice and press Recalculate. Dates that
 * are quietly wrong, which is the failure mode the whole engine exists to remove.
 *
 * ── WHY IT MATTERS MORE THAN "the dates refresh" ────────────────────────────
 *
 * `is_target_lock` marks the SLA-protected stage: upstream slip is supposed to
 * COMPRESS the remaining stages toward the committed date rather than move it, and
 * then report the breach. It cannot do that against a date it was never told
 * changed.
 */
"use strict";

const mockRecalculate = jest.fn();
const mockMoveCommitment = jest.fn();
const mockApplyValues = jest.fn();
const mockResolveMany = jest.fn();

jest.mock("../../src/modules/operations/milestone/milestone.service", () => ({
  recalculate: (...a) => mockRecalculate(...a),
  moveCommitment: (...a) => mockMoveCommitment(...a),
  instantiate: jest.fn(),
}));
jest.mock(
  "../../src/modules/operations/shipment_details/shipment_details.service",
  () => ({
    applyValues: (...a) => mockApplyValues(...a),
  }),
);
jest.mock("../../src/modules/operations/geo_place/geo_place.service", () => ({
  resolveMany: (...a) => mockResolveMany(...a),
}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(),
  audit: jest.fn(),
  resolveActorId: jest.fn(),
}));

const repo = require("../../src/modules/operations/operations_file/operations_file.repo");
const service = require("../../src/modules/operations/operations_file/operations_file.service");
const { logger } = require("../../src/config/logger");

const DOSSIER = {
  dossier_id: "d-1",
  ref: "SLAS-2026-0007",
  status: "OPEN",
  service_type_id: "st-1",
  service_type_field_set_id: "fs-1",
  details_json: {},
  pol: "Shanghai",
  pol_place_id: "gp-shanghai",
  pod: "Douala",
  pod_place_id: "gp-douala",
  eta: "2026-09-01",
  promised_delivery_date: "2026-09-10",
};

/** A connection that can open a transaction and nothing else: a save that asked
 *  the database for anything here would say so. */
const connection = () => ({
  async query(sql) {
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)) return { rows: [] };
    throw new Error("Unexpected query: " + sql);
  },
});

/** `update` with a patch, against a `before` and the row the repo returns after. */
async function update(patch, after = {}) {
  const before = { ...DOSSIER };
  jest.spyOn(repo, "getForUpdate").mockResolvedValue(before);
  jest
    .spyOn(repo, "update")
    .mockResolvedValue({ ...before, ...patch, ...after });
  return service.update(connection(), { id: "d-1", patch, actor: { user_id: "u-1" } });
}

beforeEach(() => {
  jest.restoreAllMocks();
  mockRecalculate.mockReset().mockResolvedValue({ changed: 3 });
  mockMoveCommitment.mockReset().mockResolvedValue({ moved: true, changed: 3 });
  mockApplyValues.mockReset().mockResolvedValue({ patch: {} });
  mockResolveMany.mockReset().mockResolvedValue(new Map());
});

describe("moving the target date re-plans the chain", () => {
  test("a new promised delivery date moves the commitment, which re-plans", async () => {
    // Re-planning alone left the SLA stage on its stamped date (the scheduler
    // takes that over the file's new one), so the screen kept the old
    // commitment. The promise now goes through moveCommitment, which moves the
    // stage, writes the history row and re-plans in one step.
    await update({ promised_delivery_date: "2026-09-25" });
    expect(mockMoveCommitment).toHaveBeenCalledTimes(1);
    expect(mockMoveCommitment.mock.calls[0][1]).toMatchObject({
      dossierId: "d-1",
      date: "2026-09-25",
      source: "FILE_FORM",
    });
    // No second, separate re-plan on top: moveCommitment does it.
    expect(mockRecalculate).not.toHaveBeenCalled();
  });

  test("the file's form never supplies a reason, so none is invented", async () => {
    await update({ promised_delivery_date: "2026-09-25" });
    expect(mockMoveCommitment.mock.calls[0][1].reason).toBeUndefined();
  });

  test("a new ETA re-plans but does NOT move the commitment", async () => {
    // The engine falls back to the carrier's estimate when there is no promise, so
    // an ETA correction moves the horizon on exactly those files. It is not the
    // client's promise: moving the SLA stage for a late vessel would turn the
    // carrier's delay into ours (0679).
    await update({ eta: "2026-09-06" });
    expect(mockRecalculate).toHaveBeenCalledTimes(1);
    expect(mockRecalculate.mock.calls[0][1].trigger).toBe("TARGET_CHANGED");
    expect(mockMoveCommitment).not.toHaveBeenCalled();
  });

  test("an ETA edit alongside the promise still moves the commitment once", async () => {
    await update({ promised_delivery_date: "2026-09-25", eta: "2026-09-06" });
    expect(mockMoveCommitment).toHaveBeenCalledTimes(1);
    expect(mockRecalculate).not.toHaveBeenCalled();
  });

  test("setting a promise for the first time counts as a move", async () => {
    jest
      .spyOn(repo, "getForUpdate")
      .mockResolvedValue({ ...DOSSIER, promised_delivery_date: null });
    jest
      .spyOn(repo, "update")
      .mockResolvedValue({ ...DOSSIER, promised_delivery_date: "2026-09-25" });
    await service.update(
      connection(),
      { id: "d-1", patch: { promised_delivery_date: "2026-09-25" }, actor: {} },
    );
    // This is the case the new field creates: files that have never had one.
    expect(mockMoveCommitment).toHaveBeenCalledTimes(1);
    // A first promise, so the history does not say it moved from a date nobody was given.
    expect(mockMoveCommitment.mock.calls[0][1]).toMatchObject({ date: "2026-09-25", first: true });
  });

  test("changing a promise already given is a move from it, not a first one", async () => {
    await update({ promised_delivery_date: "2026-09-25" });
    expect(mockMoveCommitment.mock.calls[0][1].first).toBe(false);
  });

  test("clearing it re-plans only: there is no new date to pin the stage to", async () => {
    jest.spyOn(repo, "getForUpdate").mockResolvedValue({ ...DOSSIER });
    jest
      .spyOn(repo, "update")
      .mockResolvedValue({ ...DOSSIER, promised_delivery_date: null });
    await service.update(
      connection(),
      { id: "d-1", patch: { promised_delivery_date: null }, actor: {} },
    );
    expect(mockRecalculate).toHaveBeenCalledTimes(1);
    expect(mockMoveCommitment).not.toHaveBeenCalled();
  });

  test("the actor travels, so the rebaseline log names who moved the date", async () => {
    await update({ promised_delivery_date: "2026-09-25" });
    expect(mockMoveCommitment.mock.calls[0][1].actor).toEqual({ user_id: "u-1" });
  });
});

describe("what does NOT trigger a re-plan", () => {
  test("an unrelated edit", async () => {
    // A re-plan on every save would rewrite planned dates and write a rebaseline
    // row for nothing, and the log is the audit trail behind every date a client
    // was shown.
    await update({ vessel_flight: "MSC ARUSHI" });
    expect(mockRecalculate).not.toHaveBeenCalled();
    expect(mockMoveCommitment).not.toHaveBeenCalled();
  });

  test("the same date sent again in a different shape", async () => {
    // These are `date` columns: they arrive as "2026-09-10" from a form and as a
    // Date from pg. Compared by value rather than by DAY, every save of an
    // untouched form would look like a change.
    await update({ promised_delivery_date: new Date("2026-09-10T00:00:00Z") });
    expect(mockRecalculate).not.toHaveBeenCalled();
    expect(mockMoveCommitment).not.toHaveBeenCalled();
  });

  test("a timestamp on the same day", async () => {
    await update({ eta: "2026-09-01T16:30:00.000Z" });
    expect(mockRecalculate).not.toHaveBeenCalled();
  });
});

describe("a chain that cannot be re-planned does not fail the save", () => {
  test("the edit is kept and the failure is logged with the file's ref", async () => {
    // A file whose ETA was just corrected must save. Stale dates are recoverable —
    // the next advance or a press of Recalculate fixes them — whereas a rejected
    // save loses the correction the operator just made.
    const warn = jest.spyOn(logger, "warn").mockImplementation(() => {});
    mockMoveCommitment.mockRejectedValue(new Error("scheduler unavailable"));

    const row = await update({ promised_delivery_date: "2026-09-25" });

    expect(row.promised_delivery_date).toBe("2026-09-25");
    expect(warn).toHaveBeenCalled();
    const [payload, message] = warn.mock.calls[0];
    expect(payload.dossier).toBe("SLAS-2026-0007");
    expect(payload.moved).toEqual(["promised_delivery_date"]);
    expect(message).toMatch(/not re-planned/i);
  });
});
