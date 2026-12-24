/**
 * Hiring, asked properly (Empower QA HIR-11, 12, 14): the day and the company
 * are required, the title and the contract go with it, and the dialog then says
 * what the server really did instead of promising a checklist.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { HireDialog } from "./hire-dialog";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const companies = vi.hoisted(() => vi.fn());
vi.mock("@/lib/hr-api", async (orig) => ({ ...(await orig<typeof import("@/lib/hr-api")>()), hiringEntities: companies }));

const ROLE = { title: "Quay Supervisor", entity_id: "ent-1", employment_type: "Internship", target_start_date: "2027-01-11" };
const RESULT = {
  provisioned_employee_id: "emp-1",
  employee_staff_no: "EMP-0042",
  employee_status: "PENDING",
  employee_reused: false,
  onboarding_checklist_id: "chk-1",
};

beforeEach(() => {
  companies.mockReset().mockResolvedValue([
    { entity_id: "ent-1", name: "First Company" },
    { entity_id: "ent-2", name: "Second Company" },
  ]);
});

describe("the hire dialog", () => {
  it("starts from the role and sends the date, the title and the contract", async () => {
    const hire = vi.fn().mockResolvedValue(RESULT);
    const onHired = vi.fn();
    renderScreen(<HireDialog name="Ada M." role={ROLE} hire={hire} onClose={() => undefined} onHired={onHired} />, {});
    expect(await screen.findByRole("textbox", { name: /Start Date/ })).toHaveValue("11/01/2027");
    // The role already says who is hiring, so nobody is asked again.
    expect(screen.queryByRole("combobox", { name: /Company/ })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Hire" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Hire" }));
    expect(hire).toHaveBeenCalledWith({ starts_on: "2027-01-11", entity_id: null, job_title: "Quay Supervisor", employment_type: "STAGE" });
    expect(await screen.findByText(/Staff number EMP-0042/)).toBeInTheDocument();
    expect(screen.getByText(/becomes active by itself on/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the Employee Record" })).toHaveAttribute("href", "/hr/employees?focus=emp-1");
    expect(onHired).toHaveBeenCalledTimes(1);
  });

  it("waits for a start date, and for a company when there are several and the role names none", async () => {
    const hire = vi.fn().mockResolvedValue(RESULT);
    renderScreen(
      <HireDialog name="Ada M." role={{ title: "Driver", entity_id: null }} hire={hire} onClose={() => undefined} onHired={() => undefined} />,
      {},
    );
    const button = await screen.findByRole("button", { name: "Hire" });
    const company = await screen.findByRole("combobox", { name: /Company/ });
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: /Start Date/ }), "04012027");
    expect(button).toBeDisabled();
    choose(company, "ent-2");
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(hire).toHaveBeenCalledWith(expect.objectContaining({ starts_on: "2027-01-04", entity_id: "ent-2" }));
  });

  it("never promises a checklist that was not made", async () => {
    const hire = vi.fn().mockResolvedValue({ ...RESULT, onboarding_checklist_id: null });
    renderScreen(<HireDialog name="Ada M." role={ROLE} hire={hire} onClose={() => undefined} onHired={() => undefined} />, {});
    const button = await screen.findByRole("button", { name: "Hire" });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(await screen.findByText("No onboarding checklist was made")).toBeInTheDocument();
    expect(screen.queryByText(/checklist is ready/)).not.toBeInTheDocument();
  });

  it("says when somebody who left before has to be brought back", async () => {
    const hire = vi.fn().mockResolvedValue({ ...RESULT, employee_reused: true, employee_status: "TERMINATED" });
    renderScreen(<HireDialog name="Ada M." role={ROLE} hire={hire} onClose={() => undefined} onHired={() => undefined} />, {});
    const button = await screen.findByRole("button", { name: "Hire" });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(await screen.findByText(/bring them back into service/)).toBeInTheDocument();
  });

  it("keeps the form open with the server's words when it refuses", async () => {
    const hire = vi.fn().mockRejectedValue(new Error("nope"));
    renderScreen(<HireDialog name="Ada M." role={ROLE} hire={hire} onClose={() => undefined} onHired={() => undefined} />, {});
    const button = await screen.findByRole("button", { name: "Hire" });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /Start Date/ })).toBeInTheDocument();
  });
});
