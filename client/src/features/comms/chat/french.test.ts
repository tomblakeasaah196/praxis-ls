/** What the chat says to somebody who reads French, where the words are not plain dictionary lines. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import i18n from "@/lib/i18n";
import { emojiName, glyphName, searchEmoji, EMOJI, CATEGORY_ORDER } from "@/lib/emoji-data";
import { EMOJI_FR } from "@/lib/emoji-fr";
import { mentionDetect } from "@praxis/shared";
import { mentionOptions, mentionOptionText } from "./mention-model";
import { forwardedText, messageWords } from "./message-words";
import { checkLabel, diagWords } from "../call/test-call-words";
import { alertWords } from "@/lib/server-words";

/** French sets « : » and « % » apart with a space that does not break. */
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");
const found = (term: string) => searchEmoji(term).map((x) => x.e);

describe("on a French screen", () => {
  beforeAll(() => i18n.changeLanguage("fr"));
  afterAll(() => i18n.changeLanguage("en"));

  it("finds an emoji by its French word, with or without its accents", () => {
    expect(found("rire")).toContain("😂");
    expect(found("pouce")[0]).toBe("👍");
    expect(found("camion").slice(0, 3)).toContain("🚚");
    expect(found("coeur")).toContain("❤️");
    expect(found("cœur")).toEqual(found("coeur"));
    expect(found("fete")).toContain("🎉");
    for (const word of ["merci", "bateau", "conteneur", "facture", "douane", "entrepôt", "urgent"]) expect(found(word), word).not.toHaveLength(0);
  });

  it("still finds it by its English word", () => {
    expect(found("truck")).toContain("🚚");
  });

  it("names every emoji, and the ones used recently whatever their skin tone", () => {
    const all = CATEGORY_ORDER.flatMap((c) => EMOJI[c]);
    expect(all.filter((x) => !EMOJI_FR[x.e]).map((x) => x.e)).toEqual([]);
    expect(emojiName(all.find((x) => x.e === "🔒")!)).toBe("Cadenas fermé");
    expect(glyphName("👍\u{1F3FD}")).toBe("Pouce levé");
  });

  it("calls everyone with @tous, and understands @all", () => {
    expect(mentionOptions([], "to").map(mentionOptionText)).toEqual(["@tous"]);
    expect(mentionOptions([], "al").map(mentionOptionText)).toEqual(["@tous"]);
    const people = [{ user_id: "u1", name: "Awa Ngono" }];
    expect(mentionDetect.mentionTargets("@tous : réunion à 9 h", people)).toEqual({ all: true, user_ids: [] });
    expect(mentionDetect.mentionTargets("@all: meeting at 9", people).all).toBe(true);
    expect(mentionDetect.mentionTargets("@toussaint", people).all).toBe(false);
  });

  it("says Praxis's own words in a message, and leaves what a person wrote", () => {
    expect(plain(messageWords(forwardedText("See you at 9: gate 2")))).toBe("Transféré : See you at 9: gate 2");
    expect(plain(messageWords(forwardedText()))).toBe("Transféré");
    expect(plain(messageWords("Points clés.\n\n[Updated call summary]"))).toBe("Points clés.\n\n[Résumé d'appel corrigé]");
    expect(plain(messageWords("Forwarded the file: see mail"))).toBe("Forwarded the file: see mail");
  });

  it("says what a call test found", () => {
    expect(plain(checkLabel("FR clip via Gemini"))).toBe("Extrait en français par Gemini");
    expect(plain(checkLabel("Your part 2 (no provider)"))).toBe("Votre enregistrement, partie 2 (aucun fournisseur)");
    expect(plain(diagWords("EN clip via Groq: only 40% of the words matched (pass mark 85%); Your part 1 (groq): 401"))).toBe(
      "Extrait en anglais par Groq : 40 % des mots reconnus seulement (minimum : 85 %) ; Votre enregistrement, partie 1 (groq) : 401",
    );
    expect(plain(diagWords("the daily call-record sweep is not scheduled; 2 call(s) still live past the 30-minute cap"))).toBe(
      "le traitement quotidien des enregistrements d'appels n'est pas programmé ; appels encore en cours après la limite de 30 minutes : 2",
    );
    expect(plain(diagWords("The worker took 7.2 s to pick up the check (limit 5 s)."))).toBe("Les traitements en arrière-plan ont mis 7,2 s à prendre la vérification (limite : 5 s).");
  });

  it("says who mentions you, with the group's name as its people wrote it", () => {
    expect(alertWords("Awa Ngono mentioned you in Operations", "Can you check?", "comms.mentioned")).toEqual({ title: "Awa Ngono vous mentionne dans Operations", body: "Can you check?" });
    expect(alertWords("Awa Ngono mentioned everyone", "Meeting", "comms.mentioned")).toEqual({ title: "Awa Ngono mentionne tout le monde", body: "Meeting" });
  });
});

describe("on an English screen", () => {
  it("writes the same messages in English", () => {
    expect(plain(messageWords("Transféré: bonjour"))).toBe("Forwarded: bonjour");
    expect(mentionOptions([], "").map(mentionOptionText)).toEqual(["@all"]);
    expect(found("camion")).toContain("🚚");
  });
});
