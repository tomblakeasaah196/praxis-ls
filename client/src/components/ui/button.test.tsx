/**
 * The icon a button takes from its verb.
 *
 * It read the English word only, so every button of the French interface was
 * plain where the English one had its icon (24/12/2026).
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Button } from "./button";

const drawing = (label: string) => {
  const { unmount } = render(<Button>{label}</Button>);
  const svg = screen.getByRole("button", { name: label }).querySelector("svg");
  const html = svg && svg.innerHTML;
  unmount();
  return html;
};

describe("the icon of a button", () => {
  it.each([
    ["Add Contact", "Ajouter un contact"],
    ["New Entity", "Nouvelle entité"],
    ["New Client", "Nouveau client"],
    ["New Location", "Nouvel emplacement"],
    ["Create Quotation", "Créer le devis"],
    ["Issue Contract", "Émettre le contrat"],
    ["Record a Deduction", "Enregistrer une retenue"],
    ["Record Costs", "Saisir les coûts"],
    ["Edit Details", "Modifier les détails"],
    ["Rename Group", "Renommer le groupe"],
    ["Remove", "Retirer"],
    ["Delete", "Supprimer"],
    ["Archive", "Archiver"],
    ["Revoke", "Révoquer"],
    ["Download", "Télécharger"],
    ["Save", "Enregistrer"],
    ["Save Calendar", "Enregistrer le calendrier"],
    ["Mark Signed", "Marquer comme signé"],
    ["Search", "Rechercher"],
    ["Filter", "Filtrer"],
    ["Retry", "Réessayer"],
    ["Submit for Approval", "Soumettre pour approbation"],
    ["Send Back", "Renvoyer"],
  ])("%s and « %s » carry the same one", (en, fr) => {
    expect(drawing(en)).toBeTruthy();
    expect(drawing(fr)).toBe(drawing(en));
  });

  it("belongs to the whole first word", () => {
    expect(drawing("Address")).toBeNull();
    expect(drawing("Nouveautés")).toBeNull();
    expect(drawing("Modifiera")).toBeNull();
  });

  it("is left out when the caller says so", () => {
    render(<Button icon={null}>Ajouter</Button>);
    expect(screen.getByRole("button", { name: "Ajouter" }).querySelector("svg")).toBeNull();
  });
});
