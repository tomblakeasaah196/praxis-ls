/**
 * Letterhead studio · a reader who may not edit the entity is not offered the
 * controls that rearrange or delete a block.
 *
 * Every letterhead write is MOD-01 `edit` (`PUT /letterhead`, the `/lines`
 * routes). The studio was handed `readOnly` and answered it by DISABLING Up,
 * Down, Move, Remove line and the token chips, so a View-only role still saw a
 * toolbar it could not use. They are not drawn now; the fields that show a
 * block's placement stay, read-only, because they are the facts.
 */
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

import { LetterheadStudio } from "./letterhead-studio";
import type * as api from "@/lib/masterdata-api";

const CONFIG = {
  entity_id: "e1",
  show_legal_form: true,
  show_share_capital: true,
  show_registered_address: true,
  show_registrations: true,
  show_contact: true,
  show_bank_block: true,
  show_establishment: true,
  logo_position: "LEFT",
  paper_size: "A4",
} as api.LetterheadConfig;

const OWN_LINE = {
  id: "custom:l1",
  row: 0,
  col: 0,
  span: 12,
  align: "left",
  size: 1,
  zone: "footer",
  kind: "text",
  weight: "normal",
  tone: "ink",
  transform: "none",
  visible: true,
  custom: true,
  authored: true,
  fixed: false,
  empty: false,
  label: { fr: "Ligne propre", en: "Own line" },
  hint: { fr: "", en: "" },
  source: { tab: "Letterhead", field: "wording" },
  toggle: [],
  lines: [{ type: "text", text: "Licensed forwarder" }],
} as unknown as api.LetterheadBlock;

const COMPOSITION = {
  language: "fr",
  header: [],
  footer: [OWN_LINE],
  empty_blocks: [],
  height: { header_mm: 0, footer_mm: 3.6 },
} as api.LetterheadComposition;

const BUNDLE = {
  config: CONFIG,
  remittance_account_id: null,
  treasury_accounts: [],
  preview: {} as api.LetterheadBundle["preview"],
  blocks: { fr: COMPOSITION, en: { ...COMPOSITION, language: "en" } },
  custom_lines: [{ line_id: "l1", zone: "footer", text_fr: "Agréé", text_en: "Licensed forwarder" }],
  catalogue: [],
  tokens: [{ token: "{{entity.rccm}}", label: "RCCM" }],
  language: "fr",
} as unknown as api.LetterheadBundle;

async function open(readOnly: boolean) {
  const user = userEvent.setup();
  renderScreen(
    <LetterheadStudio
      entityId="e1"
      bundle={BUNDLE}
      lang="fr"
      onLang={() => {}}
      onReload={() => {}}
      onSaved={() => {}}
      readOnly={readOnly}
    />,
    { routes: {} },
  );
  // Select the own line on the canvas so the inspector draws.
  await user.click(await screen.findByRole("button", { name: /Licensed forwarder|Agréé|Ligne propre/ }));
  await screen.findByText(/show on documents/i);
}

describe("Letterhead studio · access", () => {
  it("a reader who may not edit is offered no move, remove, token or add control", async () => {
    await open(true);
    expect(screen.queryByRole("button", { name: /move up/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /move down/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /move to (header|footer)/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /remove line/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "RCCM" })).toBeNull();
    expect(screen.queryByRole("button", { name: /own line in (header|footer)/i })).toBeNull();
  });

  it("a reader who may edit still sees every one of them", async () => {
    await open(false);
    expect(screen.getByRole("button", { name: /move up/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /move down/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /move to header/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /remove line/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "RCCM" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /own line in header/i })).toBeInTheDocument();
  });
});
