"use strict";
/**
 * Which tools a turn is offered (services/ai/tool-selection.js).
 *
 * Found on 23/12/2026, on a local copy: a tool is named and described in
 * English and was chosen on those words alone, so "le bon de livraison de ce
 * dossier" was offered no delivery note tool, and an accented word was cut in
 * two at its accent.
 *
 * Pinned here, against the REAL catalogue (every module's manifest) wherever
 * that is what could regress:
 *   · a question in French is offered the tools of the thing it names, for the
 *     things a person asks about every day;
 *   · a run of words the synonym list knows is one thing, not its words;
 *   · what the question names is offered whatever the conversation so far
 *     was about, and a verb or a general word names nothing;
 *   · the meaning may take the words' weakest places only: never the core's,
 *     never a tool the question names, and never for a tool that is not this
 *     person's.
 */

jest.mock("../../src/config/logger", () => ({
  logger: {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
  },
}));

const {
  selectTools,
  tokenize,
  weighted,
  describe: describeTool,
  moduleOf,
  namingWords,
  vocabulary,
  CORE_TOOLS,
  TOOL_LIMIT,
  MEANING_SEATS,
  NAME_REACH,
} = require("../../src/services/ai/tool-selection");
const { buildCatalogue, listsBehind } = require("../../src/services/ai/action-registrar");

/** The assistant's whole catalogue, as a company with every module on holds it. */
const CATALOGUE = buildCatalogue().filter((t) => t.ai_enabled);
const offered = (question, near = null, context = question) =>
  selectTools(CATALOGUE, context, TOOL_LIMIT, { question, near }).map(
    (t) => t.action_key,
  );

describe("the catalogue is large enough for the choice to matter", () => {
  it("holds several times more tools than a turn is offered", () => {
    expect(CATALOGUE.length).toBeGreaterThan(TOOL_LIMIT * 3);
  });
});

describe("a question in French is offered the tools of what it names", () => {
  // question → tools that must be among those offered. The first three are the
  // three things the owner asked the assistant about: a file, an invoice, a delivery note.
  const cases = [
    [
      "Où en est le dossier ACF-OPS-2026-0042 ?",
      ["list_dossiers", "get_dossier"],
    ],
    [
      "Quel est le montant de la facture ACF-INV-2026-0007 ?",
      ["list_final_invoices", "get_final_invoice"],
    ],
    [
      "Le bon de livraison ACF-DN-2026-0003 a-t-il été livré ?",
      ["list_delivery_notes", "get_delivery_note"],
    ],
    [
      "Quelles factures fournisseurs restent à payer ?",
      ["list_supplier_invoices"],
    ],
    ["Montre-moi la paie du mois de décembre", ["list_payroll_runs"]],
    ["Liste des bons de commande en attente", ["list_purchase_orders"]],
    ["Quels sont les devis envoyés cette semaine ?", ["list_quotations"]],
    ["Les véhicules de la flotte en panne", ["list_vehicles"]],
    ["Les demandes de fonds à approuver", ["list_cash_requests"]],
    ["Combien d'employés sont en congé ?", ["list_employees"]],
  ];
  it.each(cases)("%s", (question, wanted) => {
    const got = offered(question);
    expect(got).toHaveLength(TOOL_LIMIT);
    for (const key of wanted) expect(got).toContain(key);
  });

  it("the same questions in English still are", () => {
    expect(
      offered("Has delivery note ACF-DN-2026-0003 been delivered?"),
    ).toEqual(
      expect.arrayContaining(["list_delivery_notes", "get_delivery_note"]),
    );
    expect(offered("Which supplier invoices are still to pay?")).toContain(
      "list_supplier_invoices",
    );
    expect(offered("Show me December's payroll")).toContain(
      "list_payroll_runs",
    );
  });

  it("every tool named above exists (a renamed tool fails here, not silently)", () => {
    const keys = new Set(CATALOGUE.map((t) => t.action_key));
    for (const [, wanted] of cases)
      for (const key of wanted) expect(keys.has(key)).toBe(true);
  });
});

describe("the words of a question", () => {
  it("an accent does not cut a word in two", () => {
    const q = tokenize("Reçus de l’employé à Yaoundé");
    expect(q.has("recu")).toBe(true);
    expect(q.has("employe")).toBe(true);
    expect(q.has("yaounde")).toBe(true);
    expect(q.has("re")).toBe(false);
  });

  it("the little words of both languages are not scored", () => {
    const q = tokenize("le bon de livraison de ce dossier, how do I open it");
    for (const w of ["le", "de", "ce", "how", "do", "it"])
      expect(q.has(w)).toBe(false);
    expect(q.has("open")).toBe(true);
  });

  it("French for a thing brings the words its tools are named with", () => {
    expect([...tokenize("bon de livraison")]).toEqual(
      expect.arrayContaining(["delivery", "note"]),
    );
    expect(tokenize("les factures").has("invoice")).toBe(true);
    expect(tokenize("la paie").has("payroll")).toBe(true);
    expect([...tokenize("bons de commande")]).toEqual(
      expect.arrayContaining(["purchase", "order"]),
    );
  });

  it("a run of words the list knows is one thing, not its words", () => {
    // "request" alone is a quote request (the Sales vocabulary); in "cash request" it is not.
    expect(tokenize("the request").has("quote")).toBe(true);
    expect(tokenize("cash request for the trip").has("quote")).toBe(false);
    // A supplier invoice is not "an invoice" and "a supplier" read separately.
    const w = weighted("facture fournisseur");
    expect(w.get("supplier")).toBe(1);
    expect(w.get("invoice")).toBe(1);
    expect(w.has("bill")).toBe(false); // a word for a (final) invoice only
  });

  it("a word the question did not use counts less than one it did", () => {
    const w = weighted("shipment");
    expect(w.get("shipment")).toBe(1);
    expect(w.get("dossier")).toBeLessThan(1);
    expect(w.get("dossier")).toBeGreaterThan(0);
  });
});

describe("what a tool is called", () => {
  const tool = CATALOGUE.find((t) => t.action_key === "list_delivery_notes");

  it("its module comes from the permission it asks", () => {
    expect(moduleOf(tool)).toMatch(/^MOD-\d+/);
    expect(moduleOf({ required_permission: null })).toBeNull();
    expect(moduleOf({ required_permission: "signed-in" })).toBeNull();
  });

  it("is said in both languages for the meaning index: its screen and its area", () => {
    const text = describeTool(tool);
    expect(text).toMatch(/delivery notes/i);
    expect(text).toMatch(/Bons de livraison/);
    expect(text).toMatch(/Area: /);
  });

  it("a tool with no screen and no module is still described by its own words", () => {
    expect(
      describeTool({
        action_key: "do_a_thing",
        title: "do a thing",
        description: "Does it.",
      }),
    ).toBe("do a thing. Does it.");
  });
});

describe("the meaning may take the words' weakest places, and only those", () => {
  // Tools no word of the question names, and that are not core.
  const far = CATALOGUE.filter((t) => !CORE_TOOLS.has(t.action_key)).map(
    (t) => t.action_key,
  );
  const question = "Où en est le dossier ACF-OPS-2026-0042 ?";
  const byWords = offered(question);
  const unseen = far.filter((k) => !byWords.includes(k));

  it("without a ranking the words choose alone, as before", () => {
    expect(offered(question, null)).toEqual(byWords);
    expect(offered(question, [])).toEqual(byWords);
  });

  it("the nearest tools are brought in, best first, and never more than their places", () => {
    const near = unseen.slice(0, 40);
    const got = offered(question, near);
    expect(got).toHaveLength(TOOL_LIMIT);
    expect(new Set(got).size).toBe(TOOL_LIMIT);
    const brought = got.filter((k) => near.includes(k));
    expect(brought.length).toBeGreaterThan(0);
    expect(brought.length).toBeLessThanOrEqual(MEANING_SEATS);
    expect(brought.sort()).toEqual(near.slice(0, brought.length).sort());
    // What the words ranked highest is all still there.
    for (const k of byWords.slice(0, TOOL_LIMIT - MEANING_SEATS))
      expect(got).toContain(k);
  });

  it("never displaces the core", () => {
    const got = offered("bonjour tout le monde", unseen.slice(0, 40));
    const keys = new Set(CATALOGUE.map((t) => t.action_key));
    for (const k of CORE_TOOLS) if (keys.has(k)) expect(got).toContain(k);
  });

  it("never takes the place of a tool the question names", () => {
    const named = ["list_dossiers", "get_dossier", "open_dossier"];
    const got = offered(question, unseen.slice(0, 40));
    for (const k of named) expect(got).toContain(k);
    // Asked with every other tool ranked nearer by meaning, they are still there.
    const all = offered(
      question,
      far.filter((k) => !named.includes(k)),
    );
    for (const k of named) expect(all).toContain(k);
  });

  it("a tool that is not among this person's is never brought in by its meaning", () => {
    const mine = CATALOGUE.filter((t) => !/payroll/.test(t.action_key));
    const got = selectTools(mine, question, TOOL_LIMIT, {
      question,
      near: ["list_payroll_runs", "get_payroll_run"],
    }).map((t) => t.action_key);
    expect(got).toHaveLength(TOOL_LIMIT);
    expect(got.some((k) => /payroll/.test(k))).toBe(false);
  });

  it("a ranking shorter than its places leaves the rest to the words", () => {
    const got = offered(question, unseen.slice(0, 3));
    expect(got).toHaveLength(TOOL_LIMIT);
    expect(got).toEqual(expect.arrayContaining(unseen.slice(0, 3)));
    expect(got.filter((k) => byWords.includes(k))).toHaveLength(TOOL_LIMIT - 3);
  });

  it("a tool the words already chose is not counted twice", () => {
    const got = offered(question, [byWords[0], byWords[1], unseen[0]]);
    expect(new Set(got).size).toBe(TOOL_LIMIT);
    expect(got).toContain(unseen[0]);
  });
});

describe("what the question names is offered, whatever the conversation was about", () => {
  // Seen on a local copy, 24/12/2026: a fourth question, about a dossier, in a
  // conversation that had been about delivery notes, invoices and payroll. The
  // ranking read question and conversation as one text, and the dossier's own
  // tools came under those of the earlier turns.
  const history = [
    "Le bon de livraison ACF-DN-2026-0003 a-t-il été livré ? Delivery note delivered, proof of delivery signed by the consignee.",
    "Quel est le montant de la facture ACF-INV-2026-0007 ? Invoice total, credit note, receivable, payment received, statement.",
    "Montre-moi la paie de décembre. Payroll run, pay slips, deductions, employees, leave, contract, attendance.",
    "Purchase orders and supplier invoices to approve, cash requests, costing, quotation, lead, vehicle, fuel, work order.",
  ].join(" ");
  const question = "Où en est le dossier ACF-OPS-2026-0042 ?";
  const context = `${question} ${history}`;

  it("guards itself: without the question, that conversation does push the dossier's tools out", () => {
    expect(
      selectTools(CATALOGUE, context, TOOL_LIMIT).map((t) => t.action_key),
    ).not.toContain("get_dossier");
  });

  it("with the question, they are offered", () => {
    const got = offered(question, null, context);
    for (const k of ["list_dossiers", "get_dossier", "open_dossier"])
      expect(got).toContain(k);
  });

  it.each([
    [
      "Le bon de livraison ACF-DN-2026-0003 a-t-il été livré ?",
      ["list_delivery_notes", "get_delivery_note"],
    ],
    [
      "Quel est le montant de la facture ACF-INV-2026-0007 ?",
      ["list_final_invoices", "get_final_invoice"],
    ],
    ["Montre-moi la paie de décembre", ["list_payroll_runs"]],
    ["Which supplier invoices are still to pay?", ["list_supplier_invoices"]],
  ])("the same holds for: %s", (q, wanted) => {
    const got = offered(q, null, `${q} ${history} ${question}`);
    for (const k of wanted) expect(got).toContain(k);
  });

  it("a verb or a general word names nothing: it is in the name of too many tools", () => {
    const voc = vocabulary();
    for (const q of [
      "create one",
      "list them all",
      "show me",
      "update it please",
      "set it to done",
      "send it",
      "add one",
      "oui, vas-y",
    ]) {
      expect([...namingWords(CATALOGUE, q, voc)]).toEqual([]);
    }
    // So a bare follow-up is chosen on the conversation, exactly as before.
    expect(offered("create one", null, `create one ${history}`)).toEqual(
      selectTools(CATALOGUE, `create one ${history}`, TOOL_LIMIT).map(
        (t) => t.action_key,
      ),
    );
  });

  it("a thing names its tools, and few enough to be a name", () => {
    const voc = vocabulary();
    const names = namingWords(
      CATALOGUE,
      "Où en est le dossier ACF-OPS-2026-0042 ?",
      voc,
    );
    expect(names.has("dossier")).toBe(true);
    expect(
      namingWords(CATALOGUE, "le bon de livraison", voc).has("delivery"),
    ).toBe(true);
    expect(NAME_REACH + CORE_TOOLS.size).toBeLessThanOrEqual(TOOL_LIMIT); // what one word names fits beside the core
    for (const thing of [
      "invoice",
      "payroll",
      "quotation",
      "employee",
      "lead",
      "vehicle",
    ])
      expect(namingWords(CATALOGUE, `the ${thing}`, voc).has(thing)).toBe(true);
    // A general word is in too many names to be one.
    expect(namingWords(CATALOGUE, "the client", voc).has("client")).toBe(false);
  });

  it("the core is still offered first", () => {
    const got = offered(question, null, context);
    const keys = new Set(CATALOGUE.map((t) => t.action_key));
    for (const k of CORE_TOOLS) if (keys.has(k)) expect(got).toContain(k);
  });

  it("no question (an older caller) changes nothing", () => {
    expect(selectTools(CATALOGUE, context, TOOL_LIMIT, null)).toEqual(
      selectTools(CATALOGUE, context, TOOL_LIMIT),
    );
    expect(
      selectTools(CATALOGUE, context, TOOL_LIMIT, { question: "" }),
    ).toEqual(selectTools(CATALOGUE, context, TOOL_LIMIT));
  });
});

describe("a look-up is offered with the list its record is found in", () => {
  // "Who applied?" is answered by asking which vacancy (owner, 31/12/2026), and
  // `list_applicants` says "read list_vacancies first": the model must have it.
  const lists = listsBehind();
  const KEYS = new Set(CATALOGUE.map((t) => t.action_key));
  const QUESTIONS = [
    "Who applied?", "Who are the applicants for the vacancy?", "Who attended the training?", "How far is the file from its budget?",
    "What is our result this year?", "Quel est notre résultat cette année ?", "Show me the trial balance of December",
    "Quel est le taux de TVA au Cameroun ?", "What moved in the warehouse?", "Which papers are missing for the employee?",
    "Combien nous doivent les clients ?", "Is this client over their credit limit?",
  ];
  const ask = (question, turn = {}) => selectTools(CATALOGUE, question, TOOL_LIMIT, { question, ...turn }).map((t) => t.action_key);
  const lacking = (got) => got.filter((k) => (lists.get(k) || []).some((list) => KEYS.has(list) && !got.includes(list)));

  it("guards itself: on the words alone, some come without it", () => {
    expect(QUESTIONS.filter((q) => lacking(ask(q)).length).length).toBeGreaterThan(QUESTIONS.length / 2);
  });

  it.each(QUESTIONS)("%s", (question) => {
    const [words, got] = [ask(question), ask(question, { lists })];
    expect(lacking(got)).toEqual([]);
    expect(got).toHaveLength(words.length);
    expect(new Set(got).size).toBe(got.length);
    // What the question names, and the core, keep their places.
    const naming = [...namingWords(CATALOGUE, question, vocabulary())];
    const named = (key) => naming.some((w) => key.split("_").some((part) => part === w || part === `${w}s`));
    for (const key of words.filter((k) => CORE_TOOLS.has(k) || named(k))) expect(got).toContain(key);
  });

  // Asked as people ask it, in either language: on the words alone, with no ranking by meaning.
  it.each([
    ["Who applied?", "list_applicants"], ["Who applied for the job?", "list_applicants"], ["Qui a postulé ?", "list_applicants"], ["Montre-moi les candidats", "list_applicants"],
    ["Who attended the training?", "list_attendees"], ["Quels sont les taux de TVA ?", "list_tax_codes"],
    ["Did we make a profit this year?", "get_income_statement"], ["Quel est notre résultat cette année ?", "get_income_statement"],
    ["Montre-moi les relevés bancaires", "list_bank_statements"], ["Show me the cash counts", "list_cash_counts"],
    ["Qu'est-ce que j'ai dans mon agenda ?", "list_my_events"], ["Which files are over budget?", "cost_tracking_portfolio"], ["What did we pay yesterday?", "list_outflows"],
  ])("%s is offered %s, and where to find its record", (question, key) => {
    const got = ask(question, { lists });
    expect(got).toEqual(expect.arrayContaining([key, ...(lists.get(key) || [])]));
  });

  it("a read's lists are those it says its ids come from", () => {
    expect(lists.get("list_applicants")).toEqual(["list_vacancies"]);
    expect(lists.get("list_tax_codes")).toEqual(["list_tax_jurisdictions"]);
    expect(lists.get("get_vacancy")).toEqual(["list_vacancies"]);
  });
});

describe("a catalogue that fits is offered whole", () => {
  it("returns the list untouched, ranking or not", () => {
    const few = CATALOGUE.slice(0, 10);
    expect(selectTools(few, "anything")).toBe(few);
    expect(
      selectTools(few, "anything", TOOL_LIMIT, {
        question: "anything",
        near: ["x"],
      }),
    ).toBe(few);
  });
});
