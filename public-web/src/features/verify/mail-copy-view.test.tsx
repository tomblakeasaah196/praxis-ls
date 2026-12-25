/** The website's page for a certified copy of emails: its details, and what each answer of the file check reads as. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PublicApiError } from "@/lib/api";

const { check } = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock("@/lib/verify-file-api", () => ({ checkCopyFile: check }));

import { MailCopyView, type MailCopyPayload } from "./mail-copy-view";

const words = {
  issuedTitle: "Ce code est authentique", issuedBody: "Vérifiez le fichier.", withdrawnTitle: "Cette copie a été retirée", withdrawnBody: "Ne plus s’y fier.",
  holds: "Ce que contient la copie", checked: "Vérifié à l’émission", textKept: "Le texte n’est pas affiché.", issuer: "L’entreprise",
  fileTitle: "Vérifier le fichier", fileBody: "Ajoutez le PDF.", filePick: "Choisir le PDF", fileAgain: "Vérifier un autre fichier", fileChecking: "Comparaison…",
  fileFailed: "La vérification a échoué.", fileBusy: "Trop de vérifications.", fileNotPdf: "Choisissez un PDF.", fileTooBig: "Trop lourd.", fileOne: "Un seul fichier.", paper: "Copie papier ?",
};
const show = (status: MailCopyPayload["status"] = "ISSUED") => render(
  <MailCopyView
    code="HJ4M7KN7QYD1"
    lang="fr"
    copy={{
      kind: "mail_copy", status, words, extent: "1 des 3 e-mails", lines: [{ label: "Émise par", value: "Nadège" }], issuer: null,
      emails: [{ n: 1, title: "E-mail 1, numéro 2 sur 3", lines: [{ label: "De", value: "dg@client.cm" }], checks: [{ state: "ok", text: "Inchangé." }] }],
    }}
  />,
);
const input = (c: HTMLElement) => c.querySelector("input[type=file]") as HTMLInputElement;
const pdf = new File(["%PDF-1.4"], "copie.pdf", { type: "application/pdf" });

beforeEach(() => {
  check.mockReset();
});

describe("MailCopyView", () => {
  it("lists each email, and shows the answer for the file sent", async () => {
    check.mockResolvedValue({ state: "ok", title: "C’est exactement le fichier émis", text: "À l’octet près." });
    const { container } = show();
    expect(screen.getByText("E-mail 1, numéro 2 sur 3")).toBeInTheDocument();
    expect(screen.getByText("Inchangé.")).toBeInTheDocument();
    await userEvent.upload(input(container), pdf);
    expect(await screen.findByText(/C’est exactement le fichier émis/)).toBeInTheDocument();
    expect(check).toHaveBeenCalledWith("HJ4M7KN7QYD1", expect.any(File), expect.objectContaining({ lang: "fr" }));
    expect(screen.getByText("Vérifier un autre fichier")).toBeInTheDocument();
  });

  it("refuses what is not a PDF without sending it, and tells busy from failed", async () => {
    const { container } = show();
    await userEvent.setup({ applyAccept: false }).upload(input(container), new File(["x"], "photo.jpg", { type: "image/jpeg" }));
    expect((await screen.findAllByText(/Choisissez un PDF\./)).length).toBeGreaterThan(0);
    expect(check).not.toHaveBeenCalled();
    check.mockRejectedValueOnce(new PublicApiError("RATE_LIMITED", "slow down", 429));
    await userEvent.upload(input(container), pdf);
    expect(await screen.findByText("Trop de vérifications.")).toBeInTheDocument();
    check.mockRejectedValueOnce(new PublicApiError("NETWORK_ERROR", "offline", 0));
    await userEvent.upload(input(container), pdf);
    expect(await screen.findByText("La vérification a échoué.")).toBeInTheDocument();
  });

  it("says a withdrawn copy is withdrawn", () => {
    show("WITHDRAWN");
    expect(screen.getByText(/Cette copie a été retirée/)).toBeInTheDocument();
    expect(screen.queryByText(/authentique/)).toBeNull();
  });
});
