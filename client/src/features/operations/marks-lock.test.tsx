/**
 * Marks & Numbers in a file's form: shown, never typed, on every service
 * (OPS-02).
 *
 * The services that move no container used to offer an Edit link here, so an air
 * or a warehousing file printed whatever somebody wrote on five documents. The
 * field now says what the documents will say, from the containers or, where
 * there is none, from the package count, and it says it while the form is open.
 */
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import {
  DetailFieldGroups,
  missingRequired,
  type DetailValues,
} from "./detail-fields";
import type { FileEquipment } from "./file-marks";

const cargo = {
  code: "CARGO",
  label: "Cargo",
  seq: 10,
  fields: [
    {
      key: "package_count",
      label: "Package Count",
      data_type: "INTEGER",
      width: "HALF",
      is_required: false,
      is_client_visible: true,
      column_name: "package_count",
      facet_role: "CARGO_PACKAGES",
    },
    {
      key: "marks_numbers",
      label: "Marks & Numbers",
      data_type: "TEXT",
      width: "HALF",
      // A form that still marks it required cannot hold a file back for it.
      is_required: true,
      is_client_visible: true,
      is_readonly: true,
      column_name: "marks_numbers",
      facet_role: "CARGO_MARKS",
    },
  ],
};

const boxes = [
  {
    container_line_id: "l-1",
    container_type_ref_id: "rf20",
    container_type_code: "RF20",
    container_type_extra: { marks_token: "20'RF" },
    qty: 1,
  },
  {
    container_line_id: "l-2",
    container_type_ref_id: "hc40",
    container_type_code: "FT40HC",
    container_type_extra: { marks_token: "40'HC" },
    qty: 2,
  },
];

function Form({
  equipment,
  start = {},
}: {
  equipment?: FileEquipment;
  start?: DetailValues;
}) {
  const [values, setValues] = React.useState<DetailValues>(start);
  return (
    <DetailFieldGroups
      groups={[cargo] as never}
      values={values}
      onChange={(k, v) => setValues((s) => ({ ...s, [k]: v }))}
      equipment={equipment}
    />
  );
}

const marks = () => screen.getByRole("status", { name: /Marks & Numbers/ });

describe("marks & numbers in the detail form", () => {
  it("lists the containers of the file, before its packages", () => {
    renderScreen(
      <Form
        equipment={{ enabled: true, lines: boxes as never }}
        start={{ package_count: 24 }}
      />,
      { routes: {} },
    );
    expect(marks()).toHaveTextContent("01*20'RF, 02*40'HC");
  });

  it("follows the package count as it is typed, where there is no container", async () => {
    const user = userEvent.setup();
    renderScreen(<Form equipment={{ enabled: false }} />, { routes: {} });
    expect(marks()).toHaveTextContent("Filled from the package count");
    await user.type(screen.getByLabelText(/Package Count/), "24");
    expect(marks()).toHaveTextContent("24*PKG");
  });

  it("does not quote boxes on a service that moves none", () => {
    renderScreen(
      <Form
        equipment={{ enabled: false, lines: boxes as never }}
        start={{ package_count: 7 }}
      />,
      { routes: {} },
    );
    expect(marks()).toHaveTextContent("07*PKG");
  });

  it("offers no way to type it, on any service", () => {
    for (const enabled of [true, false]) {
      const { unmount } = renderScreen(<Form equipment={{ enabled }} />, {
        routes: {},
      });
      // The package count is the only box; marks & numbers has none, and no key.
      expect(screen.getAllByRole("textbox")).toEqual([
        screen.getByLabelText(/Package Count/),
      ]);
      expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
      unmount();
    }
  });

  it("never holds a file back, even where a form still marks it required", () => {
    expect(
      missingRequired({ groups: [cargo] } as never, {}).map((f) => f.key),
    ).toEqual([]);
  });
});
