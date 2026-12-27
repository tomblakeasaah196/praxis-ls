/**
 * The screens that offer a language, for a company allowed one (LAN-01, LAN-02).
 *
 * Each is drawn twice: with one language there is no choice on it, and with both
 * it is the screen it was. While the answer is on its way, or cannot be read,
 * both are offered: the server prints by the rule whatever it is sent.
 */
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { apiClientMock, apiError, authContextMock, renderScreen } from "@/test/screen-harness";
import { useFamilyLanguage, usePaperLanguage } from "@/lib/paper-languages";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/lib/pdfjs", async () => (await import("@/test/pdf-pages")).pdfjsMock(1));

import { FormPreview } from "@/features/masterdata/account-opening/form-preview";
import { AgreementViewer } from "@/features/hr/advance-agreement-viewer";
import type { AdvanceRequest } from "@/lib/hr-api";

const PATH = "/document-templates/languages";
const both = ["en", "fr"];
const allowed = (types: Record<string, string[]>, families: Record<string, string[]> = {}) => ({ [PATH]: { types, families } });

function Says({ docType, family }: { docType: string; family: "BUSINESS" | "STAFF" }) {
  const paper = usePaperLanguage(docType);
  const people = useFamilyLanguage(family);
  return <p>{`${paper.only} [${paper.languages}] ${people.only}`}</p>;
}
const says = (routes: Record<string, unknown>) => renderScreen(<Says docType="QUOTATION" family="STAFF" />, { routes });

describe("what is allowed", () => {
  it("one language for the type, another for the family", async () => {
    says(allowed({ QUOTATION: ["en"] }, { STAFF: ["fr"] }));
    expect(await screen.findByText("en [en] fr")).toBeInTheDocument();
  });

  it.each([
    ["both allowed", allowed({ QUOTATION: both }, { STAFF: both })],
    ["a type the server does not name", allowed({})],
    ["an answer that cannot be read", { [PATH]: apiError(500, "no") }],
  ])("%s: both, and nothing is fixed", async (_why, routes) => {
    says(routes);
    expect(await screen.findByText("null [en,fr] null")).toBeInTheDocument();
  });
});

describe("the account opening form's preview", () => {
  const open = (routes: Record<string, unknown>) =>
    renderScreen(<FormPreview layout={{} as never} sepa={false} country="CM" onCountry={vi.fn()} lang="de" onLang={vi.fn()} />, { routes });

  it("is in the company's one language, with nothing to pick", async () => {
    open(allowed({ ACCOUNT_OPENING: ["fr"] }));
    await waitFor(() => expect(screen.queryByRole("radiogroup", { name: "Language" })).toBeNull());
    expect(document.querySelector('[lang="fr"]')).not.toBeNull();
  });

  it("offers the three otherwise", async () => {
    open(allowed({ ACCOUNT_OPENING: both }));
    expect(within(await screen.findByRole("radiogroup", { name: "Language" })).getAllByRole("radio")).toHaveLength(3);
    expect(document.querySelector('[lang="de"]')).not.toBeNull();
  });
});

describe("the salary advance agreement", () => {
  const request = { salary_advance_request_id: "r1", status: "AWAITING_SIGNATURE", signed_language: null } as unknown as AdvanceRequest;
  const open = (routes: Record<string, unknown>) =>
    renderScreen(<AgreementViewer request={request} scope="self" onClose={vi.fn()} />, { routes });

  it("offers no other printing when staff papers are in one language", async () => {
    open(allowed({ SALARY_ADVANCE_AGREEMENT: ["en"] }));
    await waitFor(() => expect(screen.queryByRole("radiogroup", { name: "Agreement Language" })).toBeNull());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("offers both otherwise", async () => {
    open(allowed({ SALARY_ADVANCE_AGREEMENT: both }));
    expect(await screen.findByRole("radiogroup", { name: "Agreement Language" })).toBeInTheDocument();
  });
});
