/**
 * Score with AI from the candidate's header (REC-01, review of 16/12/2026).
 *
 * An open application (talent pool, no role of its own) had no button at all:
 * the scorer measures a CV against a role, and it had none. Owner's decision,
 * 17/12/2026: the recruiter picks the role, the candidate is scored against it,
 * and the score names that role. A candidate already on a role is still only
 * ever scored against their own.
 */
"use strict";

jest.mock("../../src/modules/hr/vacancy/vacancy.repo", () => ({
  cfg: { table: "vacancy", pk: "vacancy_id" },
  getApplicant: jest.fn(),
  findById: jest.fn(),
  listCriteria: jest.fn(async () => []),
  updateApplicant: jest.fn(async (_c, id, patch) => ({ applicant_id: id, ...patch })),
}));
jest.mock("../../src/modules/hr/vacancy/vacancy.scoring", () => ({
  assess: jest.fn(async () => ({
    ai_score: 72,
    ai_breakdown: { skills: 80, cv_read: true },
    ai_summary: "Strong customs experience.",
    ai_provisional: false,
    ai_model: "test",
  })),
}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => {}),
  audit: jest.fn(async () => {}),
  resolveActorId: jest.fn(async () => null),
}));
jest.mock("../../src/modules/hr/candidate/candidate.activity", () => ({ log: jest.fn(async () => {}) }));

const repo = require("../../src/modules/hr/vacancy/vacancy.repo");
const service = require("../../src/modules/hr/vacancy/vacancy.service");

beforeEach(() => {
  repo.getApplicant.mockReset();
  repo.findById.mockReset();
  repo.updateApplicant.mockClear();
  repo.findById.mockResolvedValue({ vacancy_id: "v-1", title: "Customs Declarant" });
});

test("an open application is scored against the role picked, and the score names it", async () => {
  repo.getApplicant.mockResolvedValue({ applicant_id: "a-1", vacancy_id: null, status: "TALENT_POOL" });
  const row = await service.scoreApplicant({}, { vacancyId: "v-1", applicantId: "a-1", actor: {} });
  expect(row.ai_score).toBe(72);
  expect(row.ai_breakdown).toMatchObject({
    skills: 80,
    cv_read: true,
    against_vacancy_id: "v-1",
    against_title: "Customs Declarant",
  });
  // Scored, not moved: the candidate stays an open application.
  const patch = repo.updateApplicant.mock.calls[0][2];
  expect(patch).not.toHaveProperty("vacancy_id");
});

test("a candidate on a role is scored against that role only, with no 'against' label", async () => {
  repo.getApplicant.mockResolvedValue({ applicant_id: "a-2", vacancy_id: "v-1" });
  const row = await service.scoreApplicant({}, { vacancyId: "v-1", applicantId: "a-2", actor: {} });
  expect(row.ai_breakdown).not.toHaveProperty("against_title");

  repo.getApplicant.mockResolvedValue({ applicant_id: "a-2", vacancy_id: "v-other" });
  expect(await service.scoreApplicant({}, { vacancyId: "v-1", applicantId: "a-2", actor: {} })).toBeNull();
  expect(repo.updateApplicant).toHaveBeenCalledTimes(1);
});
