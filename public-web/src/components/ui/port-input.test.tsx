/**
 * The website's port and airport field (PRT-02, PRT-03, PRT-05): it answers from
 * the browser before the server does, takes a name typed in full as chosen, and
 * keeps or refuses a port that is not in the list, as the company decided.
 */
import * as React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/lib/i18n";
import { forgetStarters, type Port, type PortChoice } from "@/lib/port-search";
import PortInput from "./port-input";
import { en, fr } from "./port-copy";

const port = (id: string, name: string, over: Partial<Port> = {}): Port => ({
  geo_place_id: id,
  name,
  official_name: null,
  city: name,
  country: "CM",
  kind: "SEAPORT",
  unlocode: null,
  iata: null,
  icao: null,
  other_names: [],
  traffic_rank: 50,
  ...over,
});
const DOUALA = port("p-dla", "Douala", { unlocode: "CMDLA", other_names: ["Port of Douala", "Port de Douala"] });
const SHANGHAI = port("p-sha", "Shanghai", { unlocode: "CNSHA", country: "CN", traffic_rank: 100 });
const KRIBI = port("p-kbi", "Kribi", { unlocode: "CMKBI", traffic_rank: 40 });
const CDG = port("a-cdg", "Paris Charles de Gaulle", { city: "Paris", country: "FR", kind: "AIRPORT", unlocode: "FRPAR", iata: "CDG", other_names: ["Roissy"] });

/** What the server answers, and every address asked. */
let asked: string[];
let answer: (q: string) => Port[] | "down";
let hold: Promise<void> | null;

beforeEach(async () => {
  forgetStarters();
  asked = [];
  answer = () => [];
  hold = null;
  await i18n.changeLanguage("en");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input instanceof Request ? input.url : input), "https://site.test");
      asked.push(url.pathname + url.search);
      const json = (data: unknown, status = 200) =>
        new Response(JSON.stringify({ data }), { status, headers: { "content-type": "application/json" } });
      if (url.pathname.endsWith("/starter")) return json(url.searchParams.get("kind") === "AIRPORT" ? [CDG] : [SHANGHAI, DOUALA]);
      if (hold) await hold;
      const found = answer(url.searchParams.get("q") || "");
      return found === "down" ? json(null, 503) : json({ status: "OK", results: found });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

function Field({ kind = "SEAPORT", mustPick = false, onChoice }: { kind?: "SEAPORT" | "AIRPORT"; mustPick?: boolean; onChoice?: (c: PortChoice | null) => void }) {
  const [state, setState] = React.useState<{ text: string; port: PortChoice | null }>({ text: "", port: null });
  return (
    <>
      <PortInput
        id="p"
        label="Port of loading"
        kind={kind}
        value={state.text}
        choice={state.port}
        mustPick={mustPick}
        onChange={(text, choice) => {
          setState({ text, port: choice });
          onChoice?.(choice);
        }}
      />
      <button type="button">Next</button>
    </>
  );
}

const box = () => screen.getByRole("combobox");
const type = (text: string) => {
  box().focus();
  fireEvent.change(box(), { target: { value: text } });
};
const leave = () => act(() => screen.getByRole("button", { name: "Next" }).focus());

describe("PortInput", () => {
  it("answers from the browser while the server is still being asked", async () => {
    let release = () => {};
    hold = new Promise((r) => (release = r));
    answer = () => [DOUALA];
    render(<Field />);
    await waitFor(() => expect(asked.some((u) => u.includes("/starter?kind=SEAPORT"))).toBe(true));
    type("doua");
    // The server has not answered: this row is the browser's own.
    expect(await screen.findByRole("option", { name: /Douala/ })).toHaveTextContent("CMDLA");
    release();
  });

  it("does not offer a near spelling from its short list while the server is asked", async () => {
    let release = () => {};
    hold = new Promise((r) => (release = r));
    answer = () => [DOUALA];
    render(<Field />);
    type("duala");
    await waitFor(() => expect(asked.some((u) => u.includes("q=duala"))).toBe(true));
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    release();
    expect(await screen.findByRole("option", { name: /Douala/ })).toBeInTheDocument();
  });

  it("shows name, code, city and country, and asks for the field's own kind only", async () => {
    answer = () => [CDG];
    render(<Field kind="AIRPORT" />);
    type("roissy");
    const row = await screen.findByRole("option");
    expect(row).toHaveTextContent("Paris Charles de Gaulle");
    expect(row).toHaveTextContent("Paris, France");
    // The code people know an airport by, not its UN/LOCODE.
    expect(row).toHaveTextContent("CDG");
    expect(row).not.toHaveTextContent("FRPAR");
    expect(asked.filter((u) => !u.includes("kind=AIRPORT"))).toEqual([]);
  });

  it("chooses with the keyboard and says what was chosen", async () => {
    answer = () => [DOUALA, KRIBI];
    const onChoice = vi.fn();
    render(<Field onChoice={onChoice} />);
    type("cameroon");
    // Douala is in the short list already; Kribi comes with the server's answer.
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box()).toHaveValue("Kribi");
    expect(onChoice).toHaveBeenLastCalledWith(expect.objectContaining({ geo_place_id: "p-kbi", code: "CMKBI", kind: "SEAPORT" }));
    expect(screen.getByText("CMKBI")).toBeInTheDocument();
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("drops the port when its name is edited", async () => {
    answer = () => [DOUALA];
    const onChoice = vi.fn();
    render(<Field onChoice={onChoice} />);
    type("doual");
    fireEvent.pointerDown(await screen.findByRole("option"));
    expect(onChoice).toHaveBeenLastCalledWith(expect.objectContaining({ geo_place_id: "p-dla" }));
    type("Douala terminal");
    expect(onChoice).toHaveBeenLastCalledWith(null);
  });

  it("takes a code typed in full as chosen, once the visitor moves on", async () => {
    answer = () => [DOUALA];
    render(<Field />);
    type("CMDLA");
    await screen.findByRole("option");
    leave();
    await waitFor(() => expect(box()).toHaveValue("Douala"));
    expect(screen.getByText("CMDLA")).toBeInTheDocument();
  });

  it("leaves two ports of the same name for the visitor to settle", async () => {
    answer = () => [port("v1", "Victoria", { country: "SC" }), port("v2", "Victoria", { country: "CA" })];
    render(<Field />);
    type("Victoria");
    expect(await screen.findAllByRole("option")).toHaveLength(2);
    leave();
    expect(await screen.findByText(en.toConfirmSea)).toBeInTheDocument();
  });

  it("keeps a port that is not in the list, to be confirmed", async () => {
    render(<Field />);
    type("Port of Nowhere");
    expect(await screen.findByText(en.noneSea.replace("{{term}}", "Port of Nowhere"))).toBeInTheDocument();
    expect(screen.getByText(en.noneTyped)).toBeInTheDocument();
    leave();
    expect(await screen.findByText(en.toConfirmSea)).toBeInTheDocument();
    expect(box()).toHaveValue("Port of Nowhere");
  });

  it("asks for a choice when the company wants one", async () => {
    render(<Field mustPick />);
    type("Port of Nowhere");
    expect(await screen.findByText(en.nonePick)).toBeInTheDocument();
    leave();
    expect(await screen.findByText(en.mustPickSea)).toBeInTheDocument();
  });

  it("says so when the server does not answer, and still offers what it knows", async () => {
    answer = () => "down";
    render(<Field />);
    type("Nowhere");
    expect(await screen.findByText(en.failed)).toBeInTheDocument();
    type("shang");
    expect(await screen.findByRole("option", { name: /Shanghai/ })).toBeInTheDocument();
  });

  it("speaks French", async () => {
    await i18n.changeLanguage("fr");
    answer = () => [CDG];
    render(<Field kind="AIRPORT" />);
    expect(screen.getByText(fr.hintAir)).toBeInTheDocument();
    type("roissy");
    fireEvent.pointerDown(await screen.findByRole("option"));
    expect(screen.getByText("Paris, France")).toBeInTheDocument();
  });

  it("names itself, its list and its message to a screen reader", async () => {
    answer = () => [DOUALA, KRIBI];
    render(<Field />);
    expect(box()).toHaveAccessibleName(/Port of loading/);
    expect(box()).toHaveAttribute("aria-expanded", "false");
    expect(box()).toHaveAccessibleDescription(en.hintSea);
    type("cameroun");
    const rows = await screen.findAllByRole("option");
    expect(box()).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(box().getAttribute("aria-controls") || "")).toBe(screen.getByRole("listbox"));
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    expect(box()).toHaveAttribute("aria-activedescendant", rows[0].id);
    expect(rows[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});
