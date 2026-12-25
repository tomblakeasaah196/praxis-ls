"use strict";

/**
 * Clean Up and Send in a chat (owner decisions, 24 and 25/12/2026).
 *
 * Two promises are held here. A correction that was paid for is USED: however
 * the model wraps it, it is sent, or it waits in the box with what to look at
 * (the first version threw a perfect one away over its label). And a figure, a
 * link, a reference or a name is never sent other than as the person typed it.
 */

const mockPeople = [
  { user_id: "u-jbs", name: "JBS Praxis" },
  { user_id: "u-dan", name: "NDONGO EBELLE DANIEL RENE" },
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

const real = require("../fixtures/chat-clean-up-replies.json");

const says = (message) => JSON.stringify({ message });
const people = (names) => names.map((name, i) => ({ user_id: `u${i}`, name }));
const review = (typed, answer, who = mockPeople) => rules.review(typed, says(answer), who);

describe("what the real models answered is used, every time", () => {
  const cases = Object.entries(real.replies).flatMap(([from, replies]) => replies.map((reply, i) => [from, real.typed[i], reply]));
  it.each(cases)("%s: %s", (_from, typed, reply) => {
    const out = rules.review(typed, reply, people(real.people));
    expect(out).toMatchObject({ check: [] });
    expect(out.text).not.toMatch(/<\/?(?:clean|message)>|[{}]|\\n|\b(?:stp|svp|bcp|slt|bjr)\b/);
    expect(out.text).toMatch(/^(?:\p{Lu}|@|\d)/u);
  });

  it("the message that was refused on the first day", () => {
    const reply = real.replies["gemini tags"][0];
    expect(reply).toMatch(/^<message>/);
    expect(rules.review(real.typed[0], reply, []).text).toBe(
      "Bonjour à tous. Nous avons une nouvelle procédure.\nUne fois qu'une livraison vous est confiée, vous recevez désormais un message direct "
        + "de la personne qui vous l'a donnée. Nous pouvons commencer à utiliser les fiches pour le suivi des camions et toute autre sortie.",
    );
  });
});

describe("however the answer is wrapped", () => {
  const good = "Je vous envoie le document demain.";
  it.each([
    ["the JSON asked for", `{"message": "${good}"}`],
    ["JSON under another name", `{"corrected_message": "${good}"}`],
    ["JSON in a code fence", `\`\`\`json\n{"message": "${good}"}\n\`\`\``],
    ["JSON with words around it", `Here it is:\n{"message": "${good}"}\nAnything else?`],
    ["a first go and a better one", `{"message": "Je vous envoi le document demain"}\n\nWait, that's not right:\n\n{"message": "${good}"}`],
    ["the label it came in", `<message>\n${good}\n</message>`],
    ["the old label", `<clean>${good}</clean>`],
    ["half a label", `<message>\n${good}`],
    ["an introduction", `Voici le message corrigé :\n\n${good}`],
    ["quotation marks", `"${good}"`],
    ["nothing at all", good],
  ])("%s", (_what, reply) => {
    expect(rules.review("je vous envoi le document demain", reply, [])).toEqual({ text: good, check: [] });
  });

  it("keeps the line breaks", () => {
    expect(rules.review("bonjour a tous\nle camion est la", '{"message": "Bonjour à tous.\\nLe camion est là."}', []).text).toBe("Bonjour à tous.\nLe camion est là.");
    // A model that breaks the line for real inside its JSON has still answered.
    expect(rules.review("bonjour a tous\nle camion est la", '{"message": "Bonjour à tous.\nLe camion est là."}', []).text).toBe("Bonjour à tous.\nLe camion est là.");
  });

  it("half an answer is not one", () => {
    for (const reply of ["", null, "{}", '{"message": ""}', '{"message": "Je vous envoie le docu'])
      expect(rules.review("je vous envoi le document demain", reply, [])).toBeNull();
  });
});

describe("a good correction is sent as it is", () => {
  it.each([
    [
      "Nous sommes egalement entrain de traduire l'application en francais pour vous permettre de mieux vous en sortir.",
      "Nous sommes également en train de traduire l'application en français pour vous permettre de mieux vous y retrouver.",
    ],
    ["slt cv", "Salut, ça va ?"],
    ["slt jtenvoi le doc demain matin stp merci bcp", "Salut, je t'envoie le doc demain matin, s'il te plaît. Merci beaucoup."],
    ["can u send me the BL pls, client is waitting", "Can you send me the BL, please? The client is waiting."],
    ["merci.je vous reviens demain", "Merci. Je vous reviens demain."],
    ["attends 1 peu stp", "Attends un peu, s'il te plaît."],
    ["koi 2 neuf ?", "Quoi de neuf ?"],
    ["a 2main", "À demain."],
    ["il ya 2 camions et 1 chauffeur", "Il y a 2 camions et un chauffeur."],
    ["deux camions sont la", "2 camions sont là."],
    ["le 3eme conteneur est bloque", "Le troisième conteneur est bloqué."],
    ["le 1er camion est parti", "Le premier camion est parti."],
    ["on se voit a 8h", "On se voit à 8h00."],
    ["reunion a 15h30 svp", "Réunion à 15 h 30, s'il vous plaît."],
    ["2 3 jours de retard", "2 à 3 jours de retard."],
    ["le24 on livre 1x40HC et 2x20", "Le 24, on livre 1 x 40HC et 2 x 20."],
    ["mon numero 677883102", "Mon numéro : 677 88 31 02."],
    ["le client est la, voir avec ndongo pour le dossier SLAS-2026-0042", "Le client est là. Voir avec Ndongo pour le dossier SLAS-2026-0042."],
    ["LE CLIENT EST ARRIVE AU PORT AVEC LE BL", "Le client est arrivé au port avec le BL."],
    ["hello team, le client veut savoir if we can deliver tomorow", "Hello team, le client veut savoir if we can deliver tomorrow."],
    ["- appeler le client\n- envoyer la facture de 15000", "- Appeler le client\n- Envoyer la facture de 15000"],
    ["ok........", "OK..."],
  ])("%s", (typed, corrected) => {
    expect(review(typed, corrected)).toEqual({ text: corrected, check: [] });
  });

  it("a colleague's name that is an ordinary word may be one", () => {
    const who = people(["MBALLA HAPPY LINE SANDRINE", "Grace Aimé"]);
    expect(review("I am happy to anounce it is cleared", "I am pleased to announce it is cleared.", who).check).toEqual([]);
    expect(review("j'aime pas cette facon de faire", "Je n'apprécie pas cette façon de faire.", who).check).toEqual([]);
  });

  it("keeps the house rules on dashes and apostrophes, and drops bold", () => {
    expect(review("l'agent est la, il attend le dossier", "L\u2019agent est là \u2014 **il attend** le dossier.").text)
      .toBe("L'agent est là, il attend le dossier.");
  });
});

describe("heavy texting shorthand, written out, is still the same message", () => {
  it.each([
    ["jve savoir si tu pe me dir ou t stp", "Je veux savoir si tu peux me dire où tu es, s'il te plaît."],
    ["g pa compri c koi le pb avc la fact", "Je n'ai pas compris, c'est quoi le problème avec la facture ?"],
    ["tkt c rien jgere ds 5 min", "Ne t'inquiète pas, ce n'est rien, je gère dans 5 minutes."],
    ["dsl jv etre en rtd a la reu ce matin", "Désolé, je vais être en retard à la réunion ce matin."],
    ["i need 2 talk 2 u, thx 4 ur help", "I need to talk to you, thanks for your help."],
    ["wru rn? d client is askin 4 d docs asap", "Where are you right now? The client is asking for the documents as soon as possible."],
  ])("%s", (typed, corrected) => {
    expect(review(typed, corrected)).toEqual({ text: corrected, check: [] });
  });

  it("is never set aside, even when too far from what was typed to be sure of", () => {
    const out = review("idk wen he gonna cm bt il lyk u 2 wait 4 him", "I don't know when he is going to come, but I would like you to wait for him.");
    expect(out).toEqual({ text: expect.stringContaining("wait for him"), check: [{ kind: "meaning" }] });
  });
});

describe("a writer in a language they are still learning", () => {
  it.each([
    ["I am agree with you, I have send the document since yesterday", "I agree with you. I sent the document yesterday."],
    ["pls send me the facture before midi", "Please send me the invoice before noon."],
    ["je suis fini avec le dossier, je vais envoyer toi le invoice demain", "J'ai fini le dossier. Je t'enverrai la facture demain."],
    ["their is 2 containers left, we should of called them", "There are 2 containers left. We should have called them."],
    ["jai pa compri ce ke tu ma di", "Je n'ai pas compris ce que tu m'as dit."],
    ["plis col me wen de truk arive", "Please call me when the truck arrives."],
    ["how many days you need for finish the dedouanement", "How many days do you need to finish the customs clearance?"],
    ["he say me that he come at 15h30 with 2 trucks", "He told me that he is coming at 15h30 with 2 trucks."],
    ["je me sens que ce travail prend trop long", "J'ai l'impression que ce travail prend trop de temps."],
    // Counted as English, and rightly corrected in French: it held both.
    ["je suis arrive at the port, le agent he is not here", "Je suis arrivé au port, l'agent n'est pas là."],
    ["il me manque the BL for the container MSKU4567890", "Il me manque le BL pour le conteneur MSKU4567890."],
    ["merci for your help", "Thank you for your help."],
  ])("%s", (typed, corrected) => {
    expect(review(typed, corrected)).toEqual({ text: corrected, check: [] });
  });
});

describe("full polish, whichever model answered", () => {
  it.each([
    ["attends 1 peu s'il te plaît", "Attends un peu s'il te plaît."],
    ["réunion à 15h30 svp, il y a 2 camions", "Réunion à 15h30 s'il vous plaît, il y a 2 camions."],
    ["Stp envoie le dossier, merci bcp", "S'il te plaît envoie le dossier, merci beaucoup."],
    ["The shipment is cleared", "The shipment is cleared."],
    ["- appeler le client\n- envoyer la facture", "- appeler le client\n- envoyer la facture"],
    ["Voir https://example.com/track", "Voir https://example.com/track"],
    ["MSKU4567890 est au port", "MSKU4567890 est au port."],
    ["Le compte BCP est ouvert", "Le compte BCP est ouvert."],
    ["Merci pour tout\nTom", "Merci pour tout\nTom"],
    ["Merci 👍", "Merci 👍"],
  ])("%s", (answer, finished) => {
    expect(review(answer, answer).text).toBe(finished);
  });
});

describe("what came back different is put back as typed, and sent", () => {
  it.each([
    ["a link", "voir https://jbspraxis.com pour le dossier", "Voir https://jlspraxis.com pour le dossier.", "Voir https://jbspraxis.com pour le dossier."],
    ["a longer link", "regarde https://maersk.com/track et dis moi", "Regarde https://maersk.com/tracking et dis-moi.", "Regarde https://maersk.com/track et dis-moi."],
    ["a site with no https", "va sur jbspraxis.com et dis moi", "Va sur jbspraxls.com et dis-moi.", "Va sur jbspraxis.com et dis-moi."],
    ["an address", "ecris a tom@praxis.cm demain", "Écris à tim@praxis.cm demain.", "Écris à tom@praxis.cm demain."],
    ["an amount", "la facture est de 15000 fcfa", "La facture est de 150000 FCFA.", "La facture est de 15000 FCFA."],
    ["how an amount is written", "le montant est de 1500000 fcfa", "Le montant est de 1 500 000 FCFA.", "Le montant est de 1500000 FCFA."],
    ["a decimal", "le solde est de 1,5 million", "Le solde est de 15 million.", "Le solde est de 1,5 million."],
    ["a time", "reunion a 15h30 demain", "Réunion à 15h40 demain.", "Réunion à 15h30 demain."],
    ["one amount of three", "payer 200, 300 et 400", "Payer 200, 350 et 400.", "Payer 200, 300 et 400."],
    ["a container", "voir le conteneur MSKU4567890 au port", "Voir le conteneur MSKV4567890 au port.", "Voir le conteneur MSKU4567890 au port."],
    ["a trade term", "le prix est FOB Douala", "Le prix est fob Douala.", "Le prix est FOB Douala."],
    ["a colleague's name", "demande a ndongo pour le document", "Demande à Ndengo pour le document.", "Demande à Ndongo pour le document."],
    ["an accent on a name", "demande a daniel et a rene", "Demande à Daniel et à René.", "Demande à Daniel et à Rene."],
    ["an @mention", "@Ndongo Ebelle Daniel Rene peux tu verifier", "@Ndongo Ebelle Daniel René, peux-tu vérifier ?", "@Ndongo Ebelle Daniel Rene, peux-tu vérifier ?"],
  ])("%s", (_what, typed, answer, sent) => {
    expect(review(typed, answer)).toEqual({ text: sent, check: [] });
  });
});

describe("what cannot be put back for certain waits in the box, corrected, with what to look at", () => {
  it.each([
    ["an amount that has gone", "il reste 2 conteneurs et 3 camions", "Il reste 2 conteneurs et des camions.", [{ kind: "number", value: "3" }]],
    ["a count taken for a sound", "we need 4 trucks tomorow", "We need for trucks tomorrow.", [{ kind: "number", value: "4" }]],
    ["a figure from nowhere", "je passe demain matin", "Je passe demain matin à 8 heures.", [{ kind: "number", value: "8", added: true }]],
    ["two amounts swapped", "payer 200 a paul et 300 a jean", "Payer 300 à Paul et 200 à Jean.", [{ kind: "number", value: "200" }]],
    ["a link that has gone", "voir https://jbspraxis.com pour le dossier", "Voir le site pour le dossier.", [{ kind: "link", value: "https://jbspraxis.com" }]],
    ["two links swapped", "voir https://a.com/x puis https://b.com/y", "Voir https://b.com/y puis https://a.com/x", [{ kind: "link", value: "https://a.com/x" }]],
    ["a reference that has gone", "voir le conteneur MSKU4567890 au port", "Voir le conteneur au port.", [{ kind: "reference", value: "MSKU4567890" }]],
    ["an Incoterm made ordinary", "le prix est FOB Douala", "Le prix est franco à bord à Douala.", [{ kind: "reference", value: "FOB" }]],
    ["a name that has gone", "Bonsoir Daniel, tu as le document", "Bonsoir, tu as le document ?", [{ kind: "name", value: "Daniel" }]],
    ["a question answered", "est-ce que tu es disponible demain ?", "Oui, je suis disponible demain.", [{ kind: "meaning" }]],
  ])("%s", (_what, typed, answer, check) => {
    expect(review(typed, answer)).toEqual({ text: answer, check });
  });
});

describe("what is not a correction of the message at all is set aside", () => {
  it.each([
    ["a translation", "je vous envoi le document demain", "I will send you the document tomorrow."],
    ["a translation the other way", "The driver is on the road and he will be late", "Le chauffeur est sur la route et il sera en retard."],
    ["a refusal", "ce client est vraiment un menteur et un voleur", "Je suis désolé, je ne peux pas aider avec cela."],
    ["an essay", "ok merci", "Merci beaucoup pour votre retour rapide, je reste à votre entière disposition pour toute question."],
    ["half the message", "je vous envoi le document demain et je passe au bureau lundi", "Je vous envoie."],
  ])("%s", (_what, typed, answer) => {
    expect(review(typed, answer)).toBeNull();
  });
});

describe("the longest message the composer allows", () => {
  it.each([
    ["a page of figures", "12 34 56 ".repeat(650), "12 35 56 ".repeat(650)],
    ["figures one after the other", "2x".repeat(3000), "3x".repeat(3000)],
    ["links", Array.from({ length: 400 }, (_, i) => `a${i}.com/x`).join(" "), Array.from({ length: 400 }, (_, i) => `b${i}.com/y`).join(" ")],
  ])("%s does not hold the server up", (_what, typed, answer) => {
    // It took 24 seconds before matchUp was bounded; a few hundredths since.
    const started = Date.now();
    review(typed, answer);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe("damage of any kind never leaves unnoticed", () => {
  it("20,000 good corrections, each with one figure, link or reference broken", () => {
    const base = [
      ["la facture est de 15000 fcfa pour 3 conteneurs", "La facture est de 15000 FCFA pour 3 conteneurs.", ["15000", "3 c"]],
      ["reunion a 15h30 le 24/12/2026 pour le dossier SLAS-2026-0042", "Réunion à 15h30 le 24/12/2026 pour le dossier SLAS-2026-0042.", ["15h30", "24/12/2026", "SLAS-2026-0042"]],
      ["voir https://jbspraxis.com/track/99 et ecrire a tom@praxis.cm avant 17h", "Voir https://jbspraxis.com/track/99 et écrire à tom@praxis.cm avant 17h.", ["https://jbspraxis.com/track/99", "tom@praxis.cm", "17h"]],
      ["payer 200 a paul, 350 a jean et 1.250.000 au port", "Payer 200 à Paul, 350 à Jean et 1.250.000 au port.", ["200 à Paul", "350 à Jean", "1.250.000"]],
    ];
    let seed = 7;
    const upTo = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const wrong = [];
    for (let i = 0; i < 20000; i += 1) {
      const [typed, good, must] = base[upTo(base.length)];
      const words = good.split(" ");
      const hot = words.map((w, k) => (/\d|@|http/.test(w) ? k : -1)).filter((k) => k >= 0);
      const k = hot[upTo(hot.length)];
      const letters = [...words[k]];
      const at = upTo(letters.length);
      const how = upTo(5);
      if (how === 0) letters[at] = String(upTo(10));
      else if (how === 1) letters.splice(at, 1);
      else if (how === 2) letters.splice(at, 0, "0123456789abcx"[upTo(14)]);
      else if (how === 3) letters.length = 0;
      words[k] = letters.join("");
      if (how === 4) { const o = hot[upTo(hot.length)]; [words[k], words[o]] = [words[o], words[k]]; }
      const out = review(typed, words.filter(Boolean).join(" "));
      if (out && !out.check.length && !must.every((m) => out.text.includes(m))) wrong.push(out.text);
    }
    expect(wrong).toEqual([]);
  });
});

describe("what the model is asked", () => {
  it("says which language it looks like, as a hint, and asks for it to be worked out when not sure", () => {
    expect(rules.systemPrompt("fr")).toMatch(/looks like French\./);
    expect(rules.systemPrompt("en")).toMatch(/looks like English\./);
    expect(rules.systemPrompt(null)).toMatch(/work out which/);
    // Said as a fact, it had the French half of a mixed message translated.
    for (const l of ["fr", "en", null]) expect(rules.systemPrompt(l)).toMatch(/in each language, keep both/);
  });

  it("describes every writer and every company, not one person, one keyboard or one country", () => {
    for (const l of ["fr", "en", null]) {
      expect(rules.systemPrompt(l)).toMatch(/their own language or in one they are still learning/);
      expect(rules.systemPrompt(l)).not.toMatch(/Africa|Cameroon|English keyboard/);
    }
  });

  it("asks for one JSON object, and never names the label the message comes in as the answer's", () => {
    expect(rules.systemPrompt("fr")).toMatch(/one JSON object/);
    expect(rules.systemPrompt("fr")).not.toMatch(/<clean>|<message>/);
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
  const reply = (text, extra = {}) => ({ provider: "gemini", model: "m", text, usage: {}, finishReason: "stop", ...extra });

  beforeEach(() => {
    jest.clearAllMocks();
    mockChat.mockReset();
    order.length = 0;
    mockGate.mockResolvedValue({ allowed: true });
  });

  it("returns the corrected message, and holds no connection while the model writes", async () => {
    mockChat.mockImplementation(async () => { order.push("model"); return reply(says("Merci beaucoup.")); });
    await expect(run("merci bcp")).resolves.toEqual({ text: "Merci beaucoup.", draft: null, changed: true, check: [] });
    expect(order).toEqual(["db", "release", "model", "db"]);
    expect(mockChat.mock.calls[0][0]).toMatchObject({
      vendorName: "gemini", fallbackVendor: "anthropic", temperature: 0, responseFormat: { type: "json_object" },
    });
    expect(mockRecord).toHaveBeenCalledWith({}, expect.objectContaining({ feature: "chat_cleanup", user: { user_id: "u-jbs" } }));
  });

  it("says so when there was nothing to correct", async () => {
    mockChat.mockResolvedValue(reply(says("Merci beaucoup.")));
    await expect(run("Merci beaucoup.")).resolves.toEqual({ text: "Merci beaucoup.", draft: null, changed: false, check: [] });
  });

  it("asks Claude first for a message in English", async () => {
    mockChat.mockResolvedValue(reply(says("The container has not arrived yet, call them later."), { provider: "anthropic" }));
    await run("the container dont arrived yet, call them latter");
    expect(mockChat.mock.calls[0][0]).toMatchObject({ vendorName: "anthropic", fallbackVendor: "gemini" });
  });

  it("pays once when the answer can be used, even one that must be looked at first", async () => {
    mockChat.mockResolvedValue(reply(says("La facture est pour le client.")));
    await expect(run("la facture est de 15000 pour le client")).resolves.toEqual({
      // Never in `text`: whatever sends only that cannot send a doubtful one.
      text: null, draft: "La facture est pour le client.", changed: true, check: [{ kind: "number", value: "15000" }],
    });
    expect(mockChat).toHaveBeenCalledTimes(1);
    expect(mockRecord).toHaveBeenCalledTimes(1);
  });

  it("asks the other model when the first did not correct the message, and pays for both", async () => {
    mockChat
      .mockResolvedValueOnce(reply(says("I will send you the document tomorrow.")))
      .mockResolvedValueOnce(reply(says("Je vous envoie le document demain."), { provider: "anthropic" }));
    await expect(run("je vous envoi le document demain")).resolves.toMatchObject({ text: "Je vous envoie le document demain.", check: [] });
    expect(mockChat.mock.calls[1][0]).toMatchObject({ vendorName: "anthropic", singleVendor: true });
    expect(mockRecord).toHaveBeenCalledTimes(2);
  });

  it("asks the one that has not answered yet, when the first was down", async () => {
    mockChat
      .mockResolvedValueOnce(reply("", { provider: "anthropic" }))
      .mockResolvedValueOnce(reply(says("Je vous envoie le document demain.")));
    await expect(run("je vous envoi le document demain")).resolves.toMatchObject({ text: "Je vous envoie le document demain." });
    expect(mockChat.mock.calls[1][0]).toMatchObject({ vendorName: "gemini", singleVendor: true });
  });

  it("an answer cut off part way is not used, however well it reads", async () => {
    mockChat
      .mockResolvedValueOnce(reply(says("Je vous envoie le document demain."), { finishReason: "length" }))
      .mockResolvedValueOnce(reply(says("Je vous envoie le document demain et la facture lundi."), { provider: "anthropic" }));
    await expect(run("je vous envoi le document demain et la facture lundi")).resolves.toMatchObject({
      text: "Je vous envoie le document demain et la facture lundi.",
    });
  });

  it("a doubtful first answer still beats none", async () => {
    mockChat
      .mockResolvedValueOnce(reply(says("Oui, je suis disponible demain.")))
      .mockResolvedValueOnce({ provider: null, text: "down", usage: {}, spent: [] });
    await expect(run("est-ce que tu es disponible demain ?")).resolves.toMatchObject({ check: [{ kind: "meaning" }] });
  });

  it("says so when neither gave back a correction, and nothing comes back to send", async () => {
    mockChat.mockResolvedValue(reply(says("I will send you the document tomorrow.")));
    await expect(run("je vous envoi le document demain")).rejects.toMatchObject({ code: "CLEAN_UP_FAILED", status: 422 });
    expect(mockChat).toHaveBeenCalledTimes(2);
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
