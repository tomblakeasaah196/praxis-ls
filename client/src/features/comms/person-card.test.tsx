/**
 * The person card (10 Dec 2026): a tapped avatar opens the photo large, the
 * work facts, and what the reader shares with the person in chat.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import type { PersonCard } from "@/lib/smartcomm-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const fetchPersonCard = vi.fn();
const createChannel = vi.fn();
const listShared = vi.fn();
vi.mock("@/lib/smartcomm-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/smartcomm-api")>("@/lib/smartcomm-api");
  return {
    ...actual,
    fetchPersonCard: (...a: unknown[]) => fetchPersonCard(...a),
    createChannel: (...a: unknown[]) => createChannel(...a),
    mediaObjectUrl: vi.fn(async () => "blob:photo"),
    listShared: (...a: unknown[]) => listShared(...a),
  };
});

import { PersonAvatarButton, PersonCardDialog } from "./person-card";
import { awayText, tenureText } from "./person-card-text";

const TIMOTHEE: PersonCard = {
  user_id: "u-tim",
  employee_id: "e-tim",
  full_name: "Timothee Massomba",
  avatar_ref: null,
  job_title: "Operations Lead",
  department: "Operations",
  branch: "Douala Branch",
  place_of_work: "Port of Douala",
  manager: { employee_id: "e-amina", user_id: "u-amina", full_name: "Amina Ndongo" },
  email: "timothee@example.test",
  phone_mobile: "+237 600 000 001",
  phone_desk: null,
  hired_on: "2023-10-01",
  time_zone: "Africa/Douala",
  working_hours: { start: "08:00", end: "17:00" },
  away: { kind: "leave", starts_on: "2026-12-08", ends_on: "2026-12-20", current: true },
  has_account: true,
  presence_hidden: false,
  last_seen_at: null,
  shared: {
    groups: [{ group_id: "g-ops", name: "Ops taskforce" }],
    group_count: 3,
    direct_group_id: "g-direct",
    photos: [{ media_id: "m-1", message_id: "msg-9", width: 10, height: 10 }],
    photo_count: 4,
    file_count: 1,
  },
};

const AMINA: PersonCard = {
  ...TIMOTHEE,
  user_id: "u-amina",
  employee_id: "e-amina",
  full_name: "Amina Ndongo",
  job_title: "Managing Director",
  manager: null,
  away: null,
  shared: null,
};

beforeEach(() => {
  fetchPersonCard.mockReset().mockImplementation(async (id: string) => (id === "u-amina" ? AMINA : TIMOTHEE));
  createChannel.mockReset().mockResolvedValue({ group_id: "g-direct" });
  listShared.mockReset().mockImplementation(async (_g: string, kind: string) => ({
    group_id: "g-direct",
    kind,
    items:
      kind === "PHOTOS"
        ? [{ message_id: "msg-9", media_id: "m-1", created_at: "2026-12-15T10:00:00Z" }]
        : [{ message_id: "msg-3", vault_id: "v-1", filename: "BL 2026-114.pdf", created_at: "2026-12-14T10:00:00Z" }],
    has_more: false,
    counts: { photos: 4, files: 1 },
  }));
});

/** Where the app went: the card navigates on Show in Chat. */
function Where() {
  const at = useLocation();
  return <output data-testid="where">{at.pathname + at.search}</output>;
}

describe("tenureText", () => {
  const today = new Date(2026, 11, 10); // 10/12/2026
  it("counts calendar months", () => {
    expect(tenureText("2023-10-01", today)).toBe("3 years 2 months");
    expect(tenureText("2026-07-10", today)).toBe("5 months");
    expect(tenureText("2025-12-10", today)).toBe("1 year");
    expect(tenureText("2026-12-01", today)).toBe("Joined this month");
    // A month is not complete until its day comes round.
    expect(tenureText("2026-11-11", today)).toBe("Joined this month");
    expect(tenureText("2027-01-04", today)).toBe("Starts soon");
    expect(tenureText(null, today)).toBe("");
  });
});

describe("awayText", () => {
  it("is day-first and never names the leave type", () => {
    expect(awayText({ kind: "leave", starts_on: "2026-12-08", ends_on: "2026-12-20", current: true })).toBe(
      "On leave until 20/12/2026",
    );
    expect(awayText({ kind: "mission", starts_on: "2026-12-15", ends_on: "2026-12-18", current: false })).toBe(
      "On mission from 15/12/2026 to 18/12/2026",
    );
    expect(awayText(null)).toBe("");
  });
});

describe("PersonCardDialog", () => {
  it("draws the name and photo at once, then the work facts, contacts and what is shared", async () => {
    renderScreen(
      <PersonCardDialog
        target={{ userId: "u-tim", initial: { full_name: "Timothee Massomba" } }}
        onClose={() => {}}
      />,
      { path: "/comms" },
    );
    const card = await screen.findByRole("dialog", { name: "Timothee Massomba" });
    await waitFor(() => expect(within(card).getByText("Operations Lead")).toBeInTheDocument());
    expect(within(card).getByText("On leave until 20/12/2026")).toBeInTheDocument();
    expect(within(card).getByText("Douala Branch")).toBeInTheDocument();
    expect(within(card).getByText("Port of Douala")).toBeInTheDocument();
    expect(within(card).getByText("08:00 to 17:00")).toBeInTheDocument();
    expect(within(card).getByText("Joined").nextElementSibling).toHaveTextContent("01/10/2023");
    expect(within(card).getByText("Local Time").nextElementSibling).toHaveTextContent(/^\d{2}:\d{2} in Douala$/);
    expect(within(card).getByRole("link", { name: "timothee@example.test" })).toHaveAttribute(
      "href",
      "mailto:timothee@example.test",
    );
    expect(within(card).getByRole("link", { name: "+237 600 000 001" })).toHaveAttribute("href", "tel:+237600000001");
    expect(within(card).getByRole("button", { name: "Ops taskforce" })).toBeInTheDocument();
    expect(within(card).getByText("+2 more")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "4 photos, 1 file" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Message" })).toBeInTheDocument();
  });

  it("PPL-06: pressing the picture opens it large; a person with no photo has nothing to press", async () => {
    const user = userEvent.setup();
    fetchPersonCard.mockResolvedValue({ ...TIMOTHEE, avatar_ref: "https://files.example.test/tim.webp" });
    const { unmount } = renderScreen(<PersonCardDialog target={{ userId: "u-tim" }} onClose={() => {}} />, { path: "/comms" });
    await user.click(await screen.findByRole("button", { name: "Open the photo of Timothee Massomba" }));
    expect(await screen.findByRole("img", { name: "Photo of Timothee Massomba" })).toHaveAttribute(
      "src",
      "https://files.example.test/tim.webp",
    );
    unmount();
    fetchPersonCard.mockResolvedValue(TIMOTHEE);
    renderScreen(<PersonCardDialog target={{ userId: "u-tim" }} onClose={() => {}} />, { path: "/comms" });
    await screen.findByText("Operations Lead");
    expect(screen.queryByRole("button", { name: /Open the photo of/ })).toBeNull();
  });

  it("walks to the manager's card in the same dialog, and back", async () => {
    const user = userEvent.setup();
    renderScreen(<PersonCardDialog target={{ userId: "u-tim" }} onClose={() => {}} />, { path: "/comms" });
    const card = await screen.findByRole("dialog");
    await user.click(await within(card).findByRole("button", { name: "Amina Ndongo" }));
    expect(await screen.findByRole("dialog", { name: "Amina Ndongo" })).toBeInTheDocument();
    expect(fetchPersonCard).toHaveBeenLastCalledWith("u-amina");
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("dialog", { name: "Timothee Massomba" })).toBeInTheDocument();
  });

  it("does not offer Message on the reader's own card", async () => {
    fetchPersonCard.mockResolvedValue({ ...AMINA, user_id: "u-test", full_name: "Test Operator" });
    renderScreen(<PersonCardDialog target={{ userId: "u-test" }} onClose={() => {}} />, { path: "/comms" });
    const card = await screen.findByRole("dialog", { name: "Test Operator" });
    await waitFor(() => expect(fetchPersonCard).toHaveBeenCalled());
    expect(within(card).queryByRole("button", { name: "Message" })).not.toBeInTheDocument();
  });

  it("an avatar button names the person and opens their card", async () => {
    const user = userEvent.setup();
    renderScreen(
      <PersonAvatarButton target={{ userId: "u-tim" }} label="Timothee Massomba">
        <span>TM</span>
      </PersonAvatarButton>,
      { path: "/comms" },
    );
    await user.click(screen.getByRole("button", { name: "About Timothee Massomba" }));
    expect(await screen.findByRole("dialog", { name: "Timothee Massomba" })).toBeInTheDocument();
  });

  /* Owner, 16 Dec 2026: "clicking an image here does not link to the exact
     message". A photo opens full size; Show in Chat lands on its message. */
  it("a shared photo opens full size, and Show in Chat opens its message", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderScreen(
      <>
        <PersonCardDialog target={{ userId: "u-tim" }} onClose={onClose} />
        <Where />
      </>,
      { path: "/comms" },
    );
    await user.click(await screen.findByRole("button", { name: "Open the photo" }));
    const viewer = await screen.findByRole("dialog", { name: "Photo" });
    await user.click(within(viewer).getByRole("button", { name: "Show in Chat" }));
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByTestId("where")).toHaveTextContent("/comms?channel=g-direct&message=msg-9");
  });

  it("the counts open every photo and file, and a file opens its message", async () => {
    const user = userEvent.setup();
    renderScreen(
      <>
        <PersonCardDialog target={{ userId: "u-tim" }} onClose={() => {}} />
        <Where />
      </>,
      { path: "/comms" },
    );
    await user.click(await screen.findByRole("button", { name: "4 photos, 1 file" }));
    const all = await screen.findByRole("dialog", { name: "Shared with Timothee Massomba" });
    expect(await within(all).findByRole("button", { name: "Open the photo" })).toBeInTheDocument();
    await user.click(within(all).getByRole("radio", { name: "Files" }));
    await user.click(await within(all).findByText("BL 2026-114.pdf"));
    expect(screen.getByTestId("where")).toHaveTextContent("/comms?channel=g-direct&message=msg-3");
  });
});
