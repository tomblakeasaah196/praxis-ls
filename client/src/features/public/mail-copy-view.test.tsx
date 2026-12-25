/** A certified copy of emails on the public page: its details, and the file check in the reader's language. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { ApiError } from "@/lib/api-client";
import { renderScreen } from "@/test/screen-harness";
import { MailCopyView, type MailCopyPayload } from "./mail-copy-view";

const { upload } = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock("@/lib/api-client", async () => ({ ...(await (await import("@/test/screen-harness")).apiClientMock()), uploadFile: upload }));

// The server's words, in French: none of them may come from this page.
const words = {
  title: "Copie certifiée", issuedTitle: "Ce code est authentique", issuedBody: "Vérifiez le fichier.", withdrawnTitle: "Cette copie a été retirée", withdrawnBody: "Ne plus s’y fier.",
  holds: "Ce que contient la copie", checked: "Vérifié à l’émission", textKept: "Le texte n’est pas affiché.", issuer: "L’entreprise",
  fileTitle: "Vérifier le fichier", fileBody: "Ajoutez le PDF.", filePick: "Choisir le PDF", fileAgain: "Vérifier un autre fichier", fileChecking: "Comparaison…", fileSending: "Envoi…",
  fileFailed: "La vérification a échoué.", fileBusy: "Trop de vérifications.", fileNotPdf: "Choisissez un PDF.", fileTooBig: "Trop lourd.", paper: "Copie papier ?",
};
const payload = (over: Partial<MailCopyPayload> = {}): MailCopyPayload => ({
  kind: "mail_copy", status: "ISSUED", words, extent: "1 des 3 e-mails", lines: [{ label: "Émise par", value: "Nadège" }],
  emails: [{ n: 1, title: "E-mail 1, numéro 2 sur 3", lines: [{ label: "De", value: "dg@client.cm" }], checks: [{ state: "ok", text: "Inchangé." }, { state: "info", text: "Non signé." }] }],
  issuer: { legal_name: "Transit SARL", rccm: "RC/DLA/1", niu: null, address: null }, ...over,
});
const show = (over?: Partial<MailCopyPayload>) => renderScreen(<MailCopyView code="HJ4M7KN7QYD1" copy={payload(over)} lang="fr" />);
const file = (name = "copie.pdf", type = "application/pdf") => new File(["%PDF-1.4"], name, { type });

beforeEach(() => {
  upload.mockReset();
});

describe("MailCopyView", () => {
  it("lists each email with what was checked", async () => {
    const { container } = show();
    expect(screen.getByText("E-mail 1, numéro 2 sur 3")).toBeInTheDocument();
    expect(screen.getByText("dg@client.cm")).toBeInTheDocument();
    expect(screen.getByText("Inchangé.")).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("sends the file for this code and shows the answer", async () => {
    upload.mockResolvedValue({ state: "bad", title: "Ce fichier a été modifié", text: "Le texte de l’e-mail 1." });
    const { container } = show();
    await userEvent.upload(container.querySelector("input[type=file]") as HTMLInputElement, file());
    expect(await screen.findByText(/Ce fichier a été modifié/)).toBeInTheDocument();
    expect(upload.mock.calls[0][0]).toBe("/tenant/v/HJ4M7KN7QYD1/check?lang=fr");
    expect(screen.getByText("Vérifier un autre fichier")).toBeInTheDocument();
  });

  it("refuses what is not a PDF without sending it, and tells busy from failed", async () => {
    const { container } = show();
    const input = container.querySelector("input[type=file]") as HTMLInputElement;
    await userEvent.setup({ applyAccept: false }).upload(input, file("photo.jpg", "image/jpeg"));
    expect(await screen.findByText("Choisissez un PDF.")).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
    upload.mockRejectedValue(new ApiError("RATE_LIMITED", "slow down", 429));
    await userEvent.upload(input, file());
    expect(await screen.findByText("Trop de vérifications.")).toBeInTheDocument();
  });

  it("says a withdrawn copy is withdrawn", () => {
    show({ status: "WITHDRAWN" });
    expect(screen.getByText(/Cette copie a été retirée/)).toBeInTheDocument();
    expect(screen.queryByText(/authentique/)).toBeNull();
  });
});
