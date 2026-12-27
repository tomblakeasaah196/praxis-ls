/**
 * The icon a button takes from its verb.
 *
 * It read the English word only, so every button of the French interface was
 * plain where the English one had its icon (24/12/2026).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import i18n, { tr } from "@/lib/i18n";
import { Button } from "./button";

const drawing = (label: string) => {
  const { unmount, container } = render(<Button>{label}</Button>);
  const svg = container.querySelector("button svg");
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

  /* The French of a label may start with any word. What is looked at is the
     English behind it, so no translation can take an icon away (WSP-08). */
  describe("on a French screen", () => {
    afterEach(() => i18n.changeLanguage("en"));

    it.each([
      ["Mark All Read", "Tout marquer comme lu"],
      ["Create Another", "En créer un autre"],
      ["Find Matches", "Rapprocher"],
      ["Record Advance", "Enregistrer l'avance"],
      ["Search again", "Relancer la recherche"],
      // « Exportation » is also the word for a direction, which has no icon.
      ["Export", "Exportation"],
    ])("%s keeps its icon as « %s »", async (en, fr) => {
      const inEnglish = drawing(en);
      await i18n.changeLanguage("fr");
      expect(tr(en)).toBe(fr);
      expect(inEnglish).toBeTruthy();
      expect(drawing(tr(en))).toBe(inEnglish);
    });

    it("gives none to a label that has none in English", async () => {
      expect(drawing("Withdraw Request")).toBeNull();
      await i18n.changeLanguage("fr");
      expect(tr("Withdraw Request")).toBe("Retirer la demande");
      expect(drawing(tr("Withdraw Request"))).toBeNull();
    });

    it("no button of the app loses its icon", async () => {
      // `__scaffold_check__` is the trial screen new-screen.test.ts writes and deletes while this may run.
      const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && !f.includes(".test.") && !f.includes("__scaffold_check__"));
      const labels = new Set<string>();
      for (const f of files)
        for (const [button] of readFileSync(join("src", f), "utf8").matchAll(/<Button\b[\s\S]*?<\/Button>/g))
          for (const [, label] of button.matchAll(/\btr\(\s*"([^"]+)"/g))
            // A longer one is the sentence of a hint, not a label.
            if (label.length <= 60) labels.add(label);
      expect(labels.size).toBeGreaterThan(500);
      const withIcon = [...labels].filter((l) => drawing(l));
      await i18n.changeLanguage("fr");
      expect(withIcon.filter((l) => !drawing(tr(l)))).toEqual([]);
    });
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
