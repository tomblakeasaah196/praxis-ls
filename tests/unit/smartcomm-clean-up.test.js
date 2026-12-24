"use strict";

/**
 * Clean Up and Send in a chat (owner decisions, 24/12/2026).
 *
 * One press corrects the message and sends it, so nobody reads the model's
 * words before the colleague does. What is held here is therefore mostly
 * refusal: an answer that touched a figure, a name or a link, changed the
 * language or replied to the message instead of correcting it must never come
 * back as something to send.
 */

const mockPeople = [
  { user_id: "u-jbs", name: "JBS Praxis" },
  { user_id: "u-dan", name: "MASSOMBA EKOME DANIEL RENE" },
];
const mockChat = jest.fn();
const mockGate = jest.fn();
const mockRecord = jest.fn(async () => ({}));

jest.mock("../../src/modules/smartcomm/smartcomm.repo", () => ({
  findMember: jest.fn(async (_c, _g, userId) => (userId === "u-out" ? null : { user_id: userId })),
  mentionPeople: jest.fn(async () => mockPeople),
}));
jest.mock("../../src/services/ai/llm.service", () => ({ chat: (...a) => mockChat(...a) }));
jest.mock("../../src/modules/ai/governance/governance.service", () => ({ canUseFeature: (...a) => mockGate(...a) }));
jest.mock("../../src/services/ai/orchestrator.service", () => ({ recordUsage: (...a) => mockRecord(...a) }));
jest.mock("../../src/realtime", () => ({ publish: jest.fn() }));

const rules = require("../../src/modules/smartcomm/smartcomm.cleanup.rules");
const { cleanUp } = require("../../src/modules/smartcomm/smartcomm.cleanup.service");
const { chatCleanUp } = require("@praxis/shared");

const says = (text) => `<clean>${text}</clean>`;
const review = (typed, answer, people = mockPeople) => rules.review(typed, says(answer), people);

describe("a correction is sent", () => {
  it.each([
    [
      "Nous sommes egalement entrain de traduire l'application en francais pour vous permettre de mieux vous en sortir.",
      "Nous sommes également en train de traduire l'application en français pour vous permettre de mieux vous y retrouver.",
    ],
    ["bonjour, je vous envoi le document demain apres midi", "Bonjour, je vous envoie le document demain après-midi."],
    ["slt cv", "Salut, ça va ?"],
    ["slt jtenvoi le doc demain matin stp merci bcp", "Salut, je t'envoie le doc demain matin, s'il te plaît. Merci beaucoup."],
    ["can u send me the BL pls, client is waitting", "Can you send me the BL, please? The client is waiting."],
    ["the container dont arrived yet at the port", "The container has not arrived yet at the port."],
    ["voir avec massomba pour le dossier SLAS-2026-0042", "Voir avec Massomba pour le dossier SLAS-2026-0042."],
    ["- appeler le client\n- envoyer la facture de 15000", "- Appeler le client\n- Envoyer la facture de 15000"],
    ["3eme rappel, reunion a 15h30 le 24/12/2026", "3ème rappel, réunion à 15h30 le 24/12/2026."],
  ])("%s", (typed, corrected) => {
    expect(review(typed, corrected)).toEqual({ text: corrected });
  });

  it("puts an amount back the way it was typed", () => {
    expect(review("le montant est de 1500000 fcfa", "Le montant est de 1 500 000 FCFA."))
      .toEqual({ text: "Le montant est de 1500000 FCFA." });
  });

  it("keeps the house rules on dashes and apostrophes, and drops bold", () => {
    expect(review("l'agent est la, il attend le dossier", "L’agent est là — **il attend** le dossier."))
      .toEqual({ text: "L'agent est là, il attend le dossier." });
  });

  it("reads only what is between the tags", () => {
    expect(rules.review("merci bcp", "Here it is:\n<clean>Merci beaucoup.</clean>\nAnything else?", []))
      .toEqual({ text: "Merci beaucoup." });
  });
});

describe("anything else is refused", () => {
  it.each([
    ["a changed amount", "la facture est de 15000 fcfa", "La facture est de 150000 FCFA.", "number"],
    ["a dropped amount", "il reste 2 conteneurs et 3 camions", "Il reste 2 conteneurs et des camions.", "number"],
    ["an added figure", "je passe demain matin", "Je passe demain matin à 8 heures.", "number"],
    ["two amounts swapped", "payer 200 a paul et 300 a jean", "Payer 300 à Paul et 200 à Jean.", "number"],
    ["a changed time", "reunion a 15h30 svp", "Réunion à 15h40, s'il vous plaît.", "number"],
    ["a changed reference", "voir le conteneur MSKU4567890 au port", "Voir le conteneur MSKV4567890 au port.", "name"],
    ["a colleague's name", "demande a massomba pour le document", "Demande à Mossamba pour le document.", "name"],
    ["a changed link", "regarde https://maersk.com/track svp", "Regarde https://maersk.com/tracking, s'il te plaît.", "name"],
    ["a reference with a figure too many", "voir le conteneur MSKU4567890 au port", "Voir le conteneur MSKU45678901 au port.", "name"],
    ["a changed address", "ecris a tom@praxis.cm svp", "Écris à tim@praxis.cm, s'il te plaît.", "name"],
    ["an Incoterm made ordinary", "le prix est FOB Douala", "Le prix est franco à bord à Douala.", "name"],
    ["a translation", "je vous envoi le document demain", "I will send you the document tomorrow.", "language"],
    ["an answer to the question", "est-ce que tu es disponible demain ?", "Oui, je suis disponible demain.", "meaning"],
    ["a refusal", "ce client est vraiment un menteur et un voleur", "Je suis désolé, je ne peux pas aider avec cela.", "meaning"],
    ["an essay", "ok merci", "Merci beaucoup pour votre retour rapide, je reste à votre entière disposition pour toute question.", "meaning"],
    ["a list run together", "- appeler le client\n- envoyer la facture", "Appeler le client et envoyer la facture.", "meaning"],
  ])("%s", (_what, typed, answer, problem) => {
    expect(review(typed, answer)).toEqual({ problem });
  });

  it("an answer with no tags is never sent", () => {
    expect(rules.review("merci bcp", "Merci beaucoup.", [])).toEqual({ problem: "shape" });
    expect(rules.review("merci bcp", "<clean></clean>", [])).toEqual({ problem: "shape" });
    expect(rules.review("merci bcp", "<clean>Merci beau", [])).toEqual({ problem: "shape" });
  });

  it("an @mention must still name the same person, or nobody is told", () => {
    const typed = "@Massomba Ekome Daniel Rene peux tu verifier";
    expect(review(typed, "@Massomba Ekome Daniel Rene, peux-tu vérifier ?")).toEqual({
      text: "@Massomba Ekome Daniel Rene, peux-tu vérifier ?",
    });
    expect(review(typed, "@Massomba Ekome Daniel René, peux-tu vérifier ?")).toEqual({ problem: "name" });
  });
});

describe("what the model is asked", () => {
  it("names the language when it is sure, and asks for it to be worked out when not", () => {
    expect(rules.systemPrompt("fr")).toMatch(/is in French\. Correct it in French/);
    expect(rules.systemPrompt("en")).toMatch(/is in English\. Correct it in English/);
    expect(rules.systemPrompt(null)).toMatch(/French or in English: work out which/);
  });
});

describe("which messages the button is offered on", () => {
  it("words, up to the limit; not an emoji, a figure or an empty box", () => {
    expect(chatCleanUp.canCleanUp("ok")).toBe(true);
    expect(chatCleanUp.canCleanUp("été")).toBe(true);
    for (const no of ["", "   ", "👍", "15000", "?", null, "a".repeat(chatCleanUp.MAX_TEXT + 1)])
      expect(chatCleanUp.canCleanUp(no)).toBe(false);
  });
});

describe("the service", () => {
  const order = [];
  const db = jest.fn(async (fn) => { order.push("db"); return fn({}); });
  const release = jest.fn(() => order.push("release"));
  const run = (text, userId = "u-jbs") => cleanUp({ groupId: "g-1", text, actor: { user_id: userId }, db, release });
  const reply = (text, extra = {}) => ({ provider: "gemini", model: "m", text, usage: {}, ...extra });

  beforeEach(() => {
    jest.clearAllMocks();
    mockChat.mockReset();
    order.length = 0;
    mockGate.mockResolvedValue({ allowed: true });
  });

  it("returns the corrected message, and holds no connection while the model writes", async () => {
    mockChat.mockImplementation(async () => { order.push("model"); return reply(says("Merci beaucoup.")); });
    await expect(run("merci bcp")).resolves.toEqual({ text: "Merci beaucoup.", changed: true });
    expect(order).toEqual(["db", "release", "model", "db"]);
    expect(mockChat.mock.calls[0][0]).toMatchObject({ vendorName: "gemini", fallbackVendor: "anthropic", temperature: 0 });
    expect(mockRecord).toHaveBeenCalledWith({}, expect.objectContaining({ feature: "chat_cleanup", user: { user_id: "u-jbs" } }));
  });

  it("says so when there was nothing to correct", async () => {
    mockChat.mockResolvedValue(reply(says("Merci beaucoup.")));
    await expect(run("Merci beaucoup.")).resolves.toEqual({ text: "Merci beaucoup.", changed: false });
  });

  it("tries once more, saying what was wrong, and pays for both", async () => {
    mockChat
      .mockResolvedValueOnce(reply(says("La facture est de 150000 FCFA.")))
      .mockResolvedValueOnce(reply(says("La facture est de 15000 FCFA.")));
    await expect(run("la facture est de 15000 fcfa")).resolves.toMatchObject({ text: "La facture est de 15000 FCFA." });
    expect(mockChat.mock.calls[1][0].messages[0].content).toContain(rules.RETRY.number);
    expect(mockRecord).toHaveBeenCalledTimes(2);
  });

  it("gives up after the second, and nothing comes back to send", async () => {
    mockChat.mockResolvedValue(reply(says("La facture est de 150000 FCFA.")));
    await expect(run("la facture est de 15000 fcfa")).rejects.toMatchObject({ code: "CLEAN_UP_UNSAFE", status: 422 });
    expect(mockChat).toHaveBeenCalledTimes(2);
    expect(mockRecord).toHaveBeenCalledTimes(2);
  });

  it("never sends the stub a disconnected assistant answers with", async () => {
    mockChat.mockResolvedValue({ provider: null, text: "Praxis AI is not connected yet.", usage: {}, spent: [] });
    await expect(run("merci bcp")).rejects.toMatchObject({ code: "AI_UNAVAILABLE", status: 503 });
    expect(mockChat).toHaveBeenCalledTimes(1);
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it("calls no model for a stranger, with AI off, or once the budget is used up", async () => {
    await expect(run("merci bcp", "u-out")).rejects.toMatchObject({ code: "NOT_A_MEMBER" });
    mockGate.mockResolvedValue({ allowed: false, reason: "feature disabled" });
    await expect(run("merci bcp")).rejects.toMatchObject({ code: "AI_UNAVAILABLE", status: 403 });
    mockGate.mockResolvedValue({ allowed: false, reason: "used up", budget_used_up: true });
    await expect(run("merci bcp")).rejects.toMatchObject({ code: "AI_BUDGET_USED_UP", status: 403 });
    expect(mockChat).not.toHaveBeenCalled();
  });

  it("a ledger that cannot be written does not cost the person their message", async () => {
    mockChat.mockResolvedValue(reply(says("Merci beaucoup.")));
    mockRecord.mockRejectedValueOnce(new Error("ledger down"));
    await expect(run("merci bcp")).resolves.toMatchObject({ text: "Merci beaucoup." });
  });
});
