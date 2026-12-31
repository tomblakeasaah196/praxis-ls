/**
 * What Praxis AI shows in French (words.ts): the answer's own sentence is the
 * assistant's, everything around it is the app's.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import i18n from "@/lib/i18n";
import { actionDone, actionWords, answerWords, codeWords, columnWords, doneNote, fileWords, isOwnPrompt, statusWords, stepWords } from "./words";

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");
const table = {
  id: "t1", n: 1, title: "Work orders",
  columns: [
    { key: "ref", label: "Reference", type: "text" as const },
    { key: "status", label: "Status", type: "text" as const },
    { key: "sum_total_ttc", label: "Sum Total Ttc", type: "number" as const },
  ],
  rows: [{ ref: "OT-1", status: "In progress", sum_total_ttc: 5 }, { ref: "Active", status: "Approved", sum_total_ttc: 6 }],
  total: 2,
};

afterEach(() => void i18n.changeLanguage("en"));

describe("in English", () => {
  it("leaves the server's words alone, and has nothing to send for a file", () => {
    expect(codeWords("status", "In progress")).toBe("In progress");
    expect(columnWords(table.columns[1])).toBe("Status");
    expect(fileWords([table] as never)).toEqual({});
    expect(answerWords("Praxis AI is unavailable: it is switched off for your company.")).toMatch(/^Praxis AI is/);
  });

  it("says a change that was made in a reopened conversation, without its codes", () => {
    expect(doneNote("✓ Executed create_client — name: Kribi Imports (client:91ccc9ef).")).toBe("✓ create client: done");
    expect(doneNote("There are 12 clients.")).toBeNull();
  });
});

describe("in French", () => {
  beforeEach(() => void i18n.changeLanguage("fr"));

  it("names an action, and says when it is done", () => {
    expect(actionWords("create_task")).toMatch(/^créer /);
    expect(plain(actionDone("create_task"))).toMatch(/^Créer .+ : c'est fait$/);
    expect(plain(doneNote("✓ Executed create_task — title: Appeler Kribi.") ?? "")).toMatch(/^✓ Créer /);
  });

  it("never shows as the person's words what Praxis told itself", () => {
    expect(isOwnPrompt("The previous action was just executed successfully. If there is a clear next step in this task, propose it now as an action.")).toBe(true);
    expect(isOwnPrompt("Combien de clients avons-nous ?")).toBe(false);
  });

  it("says a column by its field, a measure of one too, and a status but never a name", () => {
    expect(columnWords(table.columns[1])).toBe("Statut");
    expect(columnWords(table.columns[2])).toMatch(/\(total\)$/);
    expect(codeWords("status", "In progress")).toBe("En cours");
    expect(codeWords("ref", "Active")).toBe("Active");
    expect(plain(codeWords("tags", "3 items"))).toBe("3 éléments");
  });

  it("gives a file the words on the page, and only those the page changes", () => {
    const words = fileWords([table] as never);
    expect(words.language).toBe("fr");
    expect(words.columns).toMatchObject({ status: "Statut" });
    expect(words.values).toEqual({ "In progress": "En cours", Approved: expect.stringMatching(/^Approuv/) });
  });

  it("says what is being read while the answer is prepared, and what was read after it", () => {
    expect(plain(statusWords("Reading open work orders"))).toMatch(/^Lecture : /);
    expect(statusWords("Writing the answer")).toBe("Rédaction de la réponse");
    expect(plain(stepWords("Read clients (status: IN_PROGRESS): 4 records"))).toBe("Lecture : clients (statut : En cours), 4 résultats");
    // A period is not the « Nouveau statut » a card's "to" is, and a filter of
    // two words finds its French too.
    expect(plain(stepWords("Read clients (from: 2026-12-01, to: 2026-12-31): 2 records"))).toBe("Lecture : clients (du 01/12/2026, au 31/12/2026), 2 résultats");
    expect(plain(stepWords("Read clients (sub family: PAYROLL): 2 records"))).toMatch(/sous-famille : /);
    // Asked with too little, or for what it cannot do: not a failure.
    expect(plain(stepWords("Read clients: which one was not said"))).toBe("Lecture non faite : clients, il fallait préciser de quoi il s'agit");
    for (const why of ["which one was not said", "something it needs was not said", "it cannot be narrowed that way"]) {
      expect(plain(stepWords(`Read clients: ${why}`))).toMatch(/^Lecture non faite : clients, /);
      expect(stepWords(`Read clients: ${why}`)).not.toMatch(/said|narrowed/);
    }
  });

  it("says why there is no answer, and leaves a real one as the assistant wrote it", () => {
    expect(plain(answerWords("Praxis AI is unavailable: this month's AI budget is used up.")))
      .toBe("L'IA Praxis n'est pas disponible : le budget IA de ce mois-ci est épuisé.");
    expect(plain(answerWords("Praxis AI could not answer this question: Gemini returned an error (400): bad schema. Please try again. If it happens again, a Praxis administrator should check the AI providers in the admin console, under Integrations.")))
      .toMatch(/^L'IA Praxis n'a pas pu répondre à cette question : .*bad schema.* Réessayez\./);
    expect(answerWords("Approved.")).toBe("Approved.");
  });
});
