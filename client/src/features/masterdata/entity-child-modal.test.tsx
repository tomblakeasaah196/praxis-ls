/**
 * The entity dossier's nested add/edit modals — accessibility and coverage.
 *
 * WHY THIS FILE EXISTS. `screens.axe.test.tsx` renders every screen in four
 * states and runs axe over each, which is what caught the dossier's heading
 * order. It cannot catch anything behind a button: it never opens a modal. So
 * the largest forms in this module — the ones this work just doubled in size —
 * had no accessibility coverage at all, and the first defect found by reading
 * the diff back was exactly there: `role_tags` rendered a `<fieldset>` inside
 * the generic `<label>` wrapper, which is invalid, and made the field's label
 * toggle whichever checkbox happened to be first.
 *
 * WHAT IT ASSERTS. That the two field types added here render clean and
 * labelled — the multiselect group and the pickers built from lookups — and that
 * the collection with the most fields is axe-clean when open. It also pins the
 * `is_active` default, because "the box is unticked but the record is created
 * active" is the kind of wrong that nobody reports and everybody works around.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

// Imported AFTER the mock so this is the faked namespace — the save test spies
// on `tenant` to read the PATCH body the modal actually puts on the wire.
import * as apiClient from "@/lib/api-client";

import { EntityDossier } from "./entity-360";

const ENTITY_360 = {
  entity: {
    entity_id: "e1",
    code: "SBX",
    legal_name: "SmartBox SARL",
    legal_form: "SARL",
    country_code: "CM",
    incorporation_date: "2021-09-21",
    dissolution_date: "2026-12-11",
    registration_status: "ACTIVE",
    is_active: true,
    share_capital: 10_000_000,
    share_capital_currency: "XAF",
    default_currency: "XAF",
    logo_light_ref: "/media/smartbox.png",
  },
  structure: {
    parent_entity_id: null,
    relationship_type: null,
    ownership_percent: null,
    consolidates: false,
    is_group_parent: true,
    ancestors: [],
    children: [],
  },
  people: [],
  contacts: [
    {
      contact_id: "ct1",
      name: "Comptabilité",
      email: "compta@smartbox.cm",
      role_tags: ["BILLING", "TAX"],
      is_primary: true,
    },
  ],
  addresses: [],
  // `issued_on` deliberately carries a TIMESTAMP, which is what the API sent
  // before `shared/db/pg-date-types` — and what a cached response still can.
  // `expires_on` is the plain `YYYY-MM-DD` it sends now. Both must reach the
  // form as a value the date input can render; see the date test below.
  registrations: [
    {
      registration_id: "rg1",
      country_code: "CM",
      kind: "RCCM",
      number: "RC/DLA/2021/B/206",
      issuing_authority: "TPI Douala-Bonanjo",
      issued_on: "2021-09-21T00:00:00.000Z",
      expires_on: "2026-08-14",
      is_primary: false,
      notes: "Filed in the vendor profile folder.",
    },
  ],
  establishments: [
    {
      establishment_id: "es1",
      name: "Siège social",
      kind: "HEAD_OFFICE",
      city: "Douala",
    },
  ],
  documents: [],
  tax_registrations: [],
  tax_obligations: [],
  treasury_accounts: [],
  treasury_is_read_only: true,
  cap_table: {
    as_of: "2026-07-01",
    holder_count: 0,
    total_percent: 0,
    total_shares: 0,
    issued_capital: 0,
    balanced: true,
    findings: [],
  },
  usage: {
    journal_entries: 0,
    employees: 0,
    treasury_accounts: 0,
    subsidiaries: 0,
  },
  readiness: { ready: true, missing: [] },
  expiring_registrations: [],
  can_see_governance: true,
  // PR-01: the write gates read this. These tests exercise the edit surfaces
  // (Add/Edit/Remove/Add role), so the fixture carries the full set rather
  // than the read-only default the component falls back to when absent.
  capabilities: {
    view: true,
    edit: true,
    approve: true,
    public_story: true,
  },
  letterhead_config: null,
  letterhead_source: {},
  letterhead_preview: {
    language: "fr",
    paper_size: "A4",
    logo_position: "LEFT",
    header: {},
    footer: {},
    payment_block: { source: "none", accounts: [] },
    identifiers: [],
    empty_blocks: [],
  },
  renewals: {
    as_of: "2026-07-01",
    items: [],
    counts: { expired: 0, due: 0, approaching: 0 },
  },
};

/** Lookups the people modal fetches when it opens. */
const routes = {
  "/entities/e1/360": ENTITY_360,
  "/entities": [
    {
      entity_id: "e2",
      code: "SBXFR",
      legal_name: "SmartBox France SAS",
      // PR-09: the holder picker offers only ACTIVE entities, so the fixture
      // row has to say what it is.
      registration_status: "ACTIVE",
      is_active: true,
    },
  ],
  "/employees": [{ employee_id: "emp1", full_name: "Amina Ndoumbe" }],
  "/clients": [{ client_id: "c1", name: "Bolloré Transport" }],
  "/suppliers": [{ supplier_id: "s1", name: "Total Energies" }],
  "/users": [{ user_id: "u1", full_name: "Paul Mbarga" }],
  "/tax-jurisdictions": [
    {
      jurisdiction_id: "tj1",
      name: "Cameroun",
      country_code: "CM",
      currency: "XAF",
    },
  ],
};

const open = () =>
  renderScreen(<EntityDossier entityId="e1" onEdit={() => {}} />, { routes });

/**
 * Capture what the dossier writes, while letting its reads reach the fixtures.
 *
 * POST as well as PATCH: the create and the update paths build their body from
 * the same helper and disagree deliberately about what an empty control means,
 * so both have to be observable.
 */
function patchSpy() {
  const bodies: Record<string, unknown>[] = [];
  const readThrough = apiClient.tenant;
  const spy = vi.spyOn(apiClient, "tenant").mockImplementation((async (
    path: string,
    init?: { method?: string; body?: Record<string, unknown> },
  ) => {
    const method = init?.method;
    if (method !== "PATCH" && method !== "POST")
      return readThrough(path, init as never);
    if (init?.body) bodies.push(init.body);
    return {};
  }) as typeof apiClient.tenant);
  return { bodies, restore: () => spy.mockRestore() };
}

/** Open the dossier on the one registration row and press its Edit button. */
async function openRegistrationEdit(user: ReturnType<typeof userEvent.setup>) {
  open();
  await user.click(
    await screen.findByRole("button", { name: /identity & registrations/i }),
  );
  await user.click(
    (await screen.findAllByRole("button", { name: /^edit$/i }))[0],
  );
}

describe("Master Data · entity nested modals", () => {
  it("renders corporate statutory dates consistently as dd/mm/yyyy", async () => {
    open();
    expect(await screen.findByText("21/09/2021")).toBeInTheDocument();
    expect(await screen.findByText("11/12/2026")).toBeInTheDocument();
    expect(screen.queryByText("21 Sept 2021")).not.toBeInTheDocument();
  });

  it("the contacts modal offers every department tag, as a labelled group", async () => {
    const user = userEvent.setup();
    const { container } = open();
    await user.click(
      await screen.findByRole("button", { name: /contacts & addresses/i }),
    );
    await user.click(
      await screen.findByRole("button", { name: /add contact/i }),
    );

    // The group is a fieldset with a visible legend, not a label wrapping ten
    // checkboxes — see this file's header for what that regression looked like.
    const group = await screen.findByRole("group", { name: /departments/i });
    // `enumLabel` sentence-cases: ACCOUNTS_PAYABLE reads "Accounts payable".
    for (const tag of ["Billing", "Customs", "Treasury", "Accounts payable"]) {
      expect(within(group).getByRole("checkbox", { name: tag })).toBeTruthy();
    }
    expect(await axe(container)).toHaveNoViolations();
  });

  it("a new child starts Active, so the box matches the record that gets created", async () => {
    const user = userEvent.setup();
    open();
    await user.click(
      await screen.findByRole("button", { name: /contacts & addresses/i }),
    );
    await user.click(
      await screen.findByRole("button", { name: /add contact/i }),
    );

    expect(
      (await screen.findByRole("checkbox", { name: "Active" })).getAttribute(
        "aria-checked",
      ),
    ).toBe("true");
  });

  it("the people modal turns its foreign keys into pickers, not uuid boxes", async () => {
    const user = userEvent.setup();
    const { container } = open();
    await user.click(
      await screen.findByRole("button", { name: /people & shareholding/i }),
    );
    await user.click(
      await screen.findByRole("button", { name: /add shareholder/i }),
    );

    // Each of these was a column the API accepted, the dossier rendered, and no
    // control could set. A picker populated from a lookup is the proof it landed.
    //
    // PR-09: the corporate holder is a server-searched EntityPicker now — its
    // options arrive from `/entities?registration_status=ACTIVE&…` when the
    // popover opens, not from the lookup list this modal used to pre-fetch.
    const holder = await screen.findByRole("combobox", {
      name: /held by one of our entities/i,
    });
    await user.click(holder);
    expect(
      await screen.findByRole("option", { name: /SmartBox France SAS/ }),
    ).toBeTruthy();
    // Close it again so the axe scan below covers the modal as it is used.
    await user.type(
      screen.getByRole("combobox", { name: "Search entity" }),
      "{Escape}",
    );
    // E-07: the employee, client and supplier links search the server as
    // they are typed into. They used to be selects filled from the first page
    // of each list, so the 51st employee could never be linked.
    const seen: string[] = [];
    const readThrough = apiClient.tenant;
    const spy = vi.spyOn(apiClient, "tenant").mockImplementation(((
      path: string,
      init?: unknown,
    ) => {
      seen.push(path);
      return (readThrough as (p: string, i?: unknown) => Promise<unknown>)(path, init);
    }) as typeof apiClient.tenant);
    try {
      await user.click(
        await screen.findByRole("button", { name: /^is also an employee$/i }),
      );
      await user.type(
        await screen.findByRole("combobox", { name: /is also an employee/i }),
        "Ami",
      );
      expect(
        await screen.findByRole("option", { name: "Amina Ndoumbe" }),
      ).toBeTruthy();
      await waitFor(() =>
        expect(seen.some((p) => /^\/employees\?.*q=Ami/.test(p))).toBe(true),
      );
      await user.keyboard("{Escape}");
      await user.click(
        await screen.findByRole("button", { name: /^is also a client$/i }),
      );
      await user.type(
        await screen.findByRole("combobox", { name: /is also a client/i }),
        "Bol",
      );
      expect(
        await screen.findByRole("option", { name: "Bolloré Transport" }),
      ).toBeTruthy();
      await user.keyboard("{Escape}");
    } finally {
      spy.mockRestore();
    }

    expect(await axe(container)).toHaveNoViolations();
  });

  /**
   * The reported defect, end to end.
   *
   * "Once I enter to edit again the GET function does not bring the saved date.
   * I need to type all over again." The date control seeds from a normalised
   * `YYYY-MM-DD`; given anything else it showed an empty box while the form state
   * kept the original value — so Issued on looked unset for a date that was
   * saved, and Save posted the unrenderable value straight back, which the API
   * rejected with `issued_on: Use the format YYYY-MM-DD., That date doesn't
   * exist.` on a field nobody had touched.
   *
   * The control is now `DateField`, which reads day-first (dd/mm/yyyy) whatever
   * the browser locale while still storing and sending ISO — so the seeded value
   * shows as the day-first string here, and the save test below proves what goes
   * back on the wire is still ISO.
   */
  it("edit seeds the date controls with what was saved, so nothing has to be retyped", async () => {
    const user = userEvent.setup();
    open();
    await user.click(
      await screen.findByRole("button", { name: /identity & registrations/i }),
    );
    await user.click(
      (await screen.findAllByRole("button", { name: /^edit$/i }))[0],
    );

    // Was blank. A timestamp from the API and a plain date both have to arrive
    // in the one shape the control displays — day-first, dd/mm/yyyy.
    expect(
      (await screen.findByLabelText("Issued On")).getAttribute("value"),
    ).toBe("21/09/2021");
    expect(
      (await screen.findByLabelText("Expires On")).getAttribute("value"),
    ).toBe("14/08/2026");
    // The rest of the row is seeded too — the date was the only broken field,
    // and it is worth knowing if that stops being true.
    expect((await screen.findByLabelText("Number")).getAttribute("value")).toBe(
      "RC/DLA/2021/B/206",
    );
    expect(
      (await screen.findByLabelText("Issuing Authority")).getAttribute("value"),
    ).toBe("TPI Douala-Bonanjo");
  });

  it("saving an untouched row sends the dates back in the format the API validates", async () => {
    // The other half of the defect: what the blank control SUBMITTED. Both dates
    // must go back as `YYYY-MM-DD`, which is what `isoDate` in packages/shared
    // accepts — the timestamp that used to be sent is what produced the two red
    // lines under the form.
    const user = userEvent.setup();
    const sent: Record<string, unknown>[] = [];
    const readThrough = apiClient.tenant;
    const spy = vi.spyOn(apiClient, "tenant").mockImplementation((async (
      p: string,
      init?: { method?: string; body?: Record<string, unknown> },
    ) => {
      // Reads still have to reach the fixtures — the dossier itself is one.
      if (init?.method !== "PATCH") return readThrough(p, init as never);
      if (init.body) sent.push(init.body);
      return {};
    }) as typeof apiClient.tenant);

    try {
      open();
      await user.click(
        await screen.findByRole("button", {
          name: /identity & registrations/i,
        }),
      );
      await user.click(
        (await screen.findAllByRole("button", { name: /^edit$/i }))[0],
      );
      await user.click(await screen.findByRole("button", { name: /^save$/i }));

      await waitFor(() => expect(sent.length).toBeGreaterThan(0));
      expect(sent[0].issued_on).toBe("2021-09-21");
      expect(sent[0].expires_on).toBe("2026-08-14");
    } finally {
      spy.mockRestore();
    }
  });

  /**
   * The reported defect: an expiry entered by mistake could not be taken back.
   *
   * "I can't get to change the dates of RCCM. I made a mistake on expiry. Now I
   * edit and save and nothing happens and we remain on expired." Clearing the
   * box produced `""`, which the save filtered out before building the body —
   * so the PATCH carried no `expires_on` key, the API had nothing to SET, and
   * the request answered 200 with the row untouched. No error, no change, and
   * an "Expired" banner that could not be cleared.
   */
  it("clearing a date sends null, so the column is actually emptied", async () => {
    const user = userEvent.setup();
    const sent = patchSpy();
    try {
      await openRegistrationEdit(user);
      await user.clear(await screen.findByLabelText("Expires On"));
      await user.click(await screen.findByRole("button", { name: /^save$/i }));

      await waitFor(() => expect(sent.bodies.length).toBeGreaterThan(0));
      // Not absent — `null`. An omitted key leaves the old value in place,
      // which is precisely what the operator was fighting.
      expect(sent.bodies[0]).toHaveProperty("expires_on", null);
      // Nothing else on the row was disturbed on its way past.
      expect(sent.bodies[0].number).toBe("RC/DLA/2021/B/206");
      expect(sent.bodies[0].issued_on).toBe("2021-09-21");
    } finally {
      sent.restore();
    }
  });

  it("correcting a date sends the corrected date", async () => {
    const user = userEvent.setup();
    const sent = patchSpy();
    try {
      await openRegistrationEdit(user);
      const expires = await screen.findByLabelText("Expires On");
      await user.clear(expires);
      // Typed day-first, as the control reads; stored and sent as ISO.
      await user.type(expires, "14082027");
      await user.click(await screen.findByRole("button", { name: /^save$/i }));

      await waitFor(() => expect(sent.bodies.length).toBeGreaterThan(0));
      expect(sent.bodies[0].expires_on).toBe("2027-08-14");
    } finally {
      sent.restore();
    }
  });

  it("a CREATE still omits the boxes nobody filled in", async () => {
    // The other half of the contract. On a new row an empty control means "not
    // filled in", and sending a null for it would write blanks over the column
    // defaults and the 0515 triggers that derive them.
    const user = userEvent.setup();
    const sent = patchSpy();
    try {
      open();
      await user.click(
        await screen.findByRole("button", {
          name: /identity & registrations/i,
        }),
      );
      await user.click(
        await screen.findByRole("button", { name: /add registration/i }),
      );
      // `/^Type/` rather than "Type": the field's hint sits inside the label.
      await user.type(await screen.findByLabelText(/^Type/), "NIU");
      await user.click(await screen.findByRole("button", { name: /^save$/i }));

      await waitFor(() => expect(sent.bodies.length).toBeGreaterThan(0));
      expect(sent.bodies[0]).toEqual({ kind: "NIU" });
    } finally {
      sent.restore();
    }
  });

  it("the tax-registration modal can set the jurisdiction its table prints", async () => {
    const user = userEvent.setup();
    open();
    await user.click(
      await screen.findByRole("button", { name: /tax & jurisdiction/i }),
    );
    await user.click(
      await screen.findByRole("button", { name: /^add tax registration$/i }),
    );

    // `jurisdiction_name` was rendered in the table and could never be populated,
    // because nothing could write the id it is joined from.
    const jur = await screen.findByRole("combobox", {
      name: /tax jurisdiction/i,
    });
    await waitFor(() =>
      expect(
        within(jur).getByRole("option", { name: /Cameroun/ }),
      ).toBeTruthy(),
    );
  });
});
