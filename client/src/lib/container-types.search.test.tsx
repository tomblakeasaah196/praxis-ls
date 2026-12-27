/**
 * A refrigerated container is found by any of the words people use for it
 * (FIL-08), in either language, whatever the type's own name says.
 */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Select } from "@/components/ui/select";
import { searchWords } from "./container-types";

const reefer = { code: "RF20", extra: { family: "REEFER" } };
// More than ten options, so the list has its search box.
const dry = Array.from({ length: 11 }, (_, i) => ({ code: `D${i}`, extra: { family: "DRY" } }));

describe("searching a container type", () => {
  it.each(["reefer", "frigo", "refrigerated", "réfrigéré"])("finds the reefer by %s", async (word) => {
    const user = userEvent.setup();
    render(
      <Select aria-label="Container Type" value="" onChange={() => {}}>
        {[reefer, ...dry].map((t) => (
          <option key={t.code} value={t.code} data-keywords={searchWords(t)}>
            {t.code}
          </option>
        ))}
      </Select>,
    );
    await user.click(screen.getByRole("combobox", { name: "Container Type" }));
    await user.type(screen.getByRole("combobox", { name: "Search" }), word);
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["RF20"]);
  });
});
