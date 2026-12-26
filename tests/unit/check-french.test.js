"use strict";
/**
 * The French gate, `scripts/check-french.js` (doc/TRANSLATION_GUIDE.md §8).
 *
 * A gate that stops seeing something says "clean", so each rule is held to a
 * small source that breaks it and one that is right. The scanners are given
 * their files here; nothing is read from the real app but the seed at the end.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { scanScreens } = require("../../scripts/french/screens");
const { scanServer } = require("../../scripts/french/server");
const { scanStatuses } = require("../../scripts/french/statuses");
const { readDictionary, frenchOf, addPairs } = require("../../scripts/french/dictionary");
const { wrongWith, listed, newOnes, shorter, grown } = require("../../scripts/check-french");

const ROOT = path.join(__dirname, "../..");
const dictionary = (strings, nav = {}, hr = {}) => {
  const block = (o) => `{ ${Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(", ")} }`;
  const half = (name) => `export const ${name} = { strings: ${block(strings)}, nav: ${block(nav)}, hr: ${block(hr)} };`;
  return `${half("en")}\n${half("fr")}`;
};
const FRENCH = frenchOf(readDictionary(dictionary(
  { Save: "Enregistrer", Open: "Ouvrir", Paid: "Payé", Left_alignment: "Gauche", "{{n}} file": "{{n}} fichier", "{{n}} files": "{{n}} fichiers", "Client {{code}} is on hold": "Le client {{code}} est bloqué", "Client not found": "Client introuvable" },
  { Approvals: "Approbations" },
  { title: "Personnel" },
)));

const IMPORTS = `import { tr, tv, trc, trx, tn, navT, trIn, screenLang } from "@/lib/i18n";\nimport { enumLabel, labelOf, money } from "@/lib/format";\nimport { countryName } from "@/lib/names";\n`;
/** What the check finds in one screen: `["raw Add a Bank"]`. `more` is other files, by their path under client/src. */
function screen(body, more = {}) {
  const at = (file) => path.join(ROOT, "client/src", file);
  const sources = { [at("features/x/screen.tsx")]: IMPORTS + body };
  for (const [file, source] of Object.entries(more)) sources[at(file)] = source;
  return scanScreens({ root: ROOT, french: FRENCH, sources })
    .filter((f) => f.file === "client/src/features/x/screen.tsx")
    .map((f) => `${f.rule} ${f.text}`);
}
const inside = (jsx, before = "") => screen(`export function Page(props) { ${before} return ${jsx}; }`);

describe("the screens: a text that is asked for", () => {
  it("passes when the dictionary has it, and says so when it does not", () => {
    expect(inside(`<b>{tr("Save")}</b>`)).toEqual([]);
    expect(inside(`<b>{tr("Save Changes")}</b>`)).toEqual(["missing Save Changes"]);
  });

  it("reads both arms of a choice, both forms of a count, and a meaning of its own", () => {
    expect(inside(`<b>{tr(props.a ? "Save" : "Save It")}</b>`)).toEqual(["missing Save It"]);
    expect(inside(`<b>{tn(props.n, "{{n}} file", "{{n}} files")}</b>`)).toEqual([]);
    expect(inside(`<b>{tn(props.n, "{{n}} row", "{{n}} rows")}</b>`)).toEqual(["missing {{n}} row", "missing {{n}} rows"]);
    expect(inside(`<b>{trc("Left", "alignment")}</b>`)).toEqual([]);
    expect(inside(`<b>{trc("Left", "staff")}</b>`)).toEqual(["missing Left"]);
    expect(inside(`<b>{tn(props.n, "Left", "Left", "alignment")}</b>`)).toEqual([]);
    expect(inside(`<b>{tn(props.n, "Left", "Left", { who: props.name })}</b>`)).toEqual(["missing Left", "missing Left"]);
  });

  it("reads what fills a gap: it is read inside the French sentence", () => {
    expect(inside(`<b>{tv("Client {{code}} is on hold", { code: props.code || "This client" })}</b>`)).toEqual(["raw This client"]);
    expect(inside(`<b>{tv("Client {{code}} is on hold", { code: props.code })}</b>`)).toEqual([]);
    expect(inside(`<b>{tv("Client {{code}} is on hold", { code: KIND[props.kind] })}</b>`, `const KIND = {};`)).toEqual([]);
    expect(screen(`const KIND = { OPEN: "Open" };\nexport function Page(props) { return <b>{tv("Client {{code}} is on hold", { code: KIND[props.kind] })}</b>; }`)).toEqual(["drawn KIND[…]"]);
  });

  it("knows the menus' own list and the dotted keys", () => {
    expect(inside(`<b>{navT(t, "Approvals")}{t("hr.title")}</b>`)).toEqual([]);
    expect(inside(`<b>{navT(t, "Audit Trail")}{t("hr.subtitle")}</b>`)).toEqual(["missing Audit Trail", "missing hr.subtitle"]);
    // A page's title is its name in the menu: tr() finds it there.
    expect(inside(`<b>{tr("Approvals")}</b>`)).toEqual([]);
  });

  it("refuses a sentence built before it is looked up", () => {
    expect(inside("<b>{tr(`Expires on ${props.date}`)}</b>")).toEqual(["raw Expires on ${…}"]);
  });
});

describe("the screens: a text nobody asked for", () => {
  it.each([
    ["between two tags", `<p>Pick a bank first.</p>`, "Pick a bank first."],
    ["a small lone word", `<span>match</span>`, "match"],
    ["a component's label", `<Field label="Legal Name" />`, "Legal Name"],
    ["an element's title", `<button title="Close the panel" />`, "Close the panel"],
    ["what a screen reader says", `<button aria-label="Close" />`, "Close"],
    ["one arm of a choice", `<p>{props.a ? "Nothing here yet" : null}</p>`, "Nothing here yet"],
    ["a sentence around a value", "<p>{`Expires on ${props.date}`}</p>", "Expires on ${…}"],
    ["a list made on the spot", `<Tabs tabs={[{ key: "a", label: "Bank Details" }]} />`, "Bank Details"],
    ["what fills a text", "<Modal title={`${props.a ? tr(\"Paid\") : \"Bank Details\"} · ${props.name}`} />", "Bank Details"],
  ])("%s", (_, jsx, text) => {
    expect(inside(jsx)).toEqual([`raw ${text}`]);
  });

  it("reads the heads of a table built outside the page that draws it", () => {
    const table = (label) => screen(`function rowsOf(data) { return { headers: [{ label: ${label} }], rows: data }; }`);
    expect(table(`"Paid"`)).toEqual(["raw Paid"]);
    expect(table(`tr("Paid")`)).toEqual([]);
  });

  it("follows a text through the constant it was put in", () => {
    expect(inside(`<Modal title={title} />`, `const title = props.id ? "Edit Client" : tr("Save");`)).toEqual(["raw Edit Client"]);
  });

  it("reads a phrase given to a component under a name that mostly holds codes", () => {
    expect(inside(`<KpiTile value="Not set yet" />`)).toEqual(["raw Not set yet"]);
    expect(inside(`<StatusPill status="On site" />`)).toEqual(["raw On site"]);
    // A code, a tab's address, what a choice stores.
    expect(inside(`<StatusPill status="DRAFT" />`)).toEqual([]);
    expect(inside(`<TabsContent value="Identity & Registrations" />`)).toEqual([]);
  });

  it("reads what is announced", () => {
    expect(inside(`<b />`, `const go = () => toast.success("Bank account added.");`)).toEqual(["raw Bank account added."]);
    expect(inside(`<b />`, `const go = () => confirm({ title: "Delete it for good?" });`)).toEqual(["raw Delete it for good?"]);
  });
});

describe("the screens: words kept in a constant", () => {
  const TABS = `const TABS = [{ key: "open", label: "Open" }];`;

  it("wants their French in the dictionary", () => {
    expect(screen(`const TABS = [{ key: "bank", label: "Banking & Treasury" }];`)).toEqual(["label Banking & Treasury"]);
    expect(screen(`const STATUS = { PAID: "Paid", LATE: "Running late" };`)).toEqual(["label Running late"]);
  });

  it("wants them wrapped where they are drawn", () => {
    expect(screen(`${TABS} export const Page = () => <>{TABS.map((t) => <b key={t.key}>{t.label}</b>)}</>;`)).toEqual(["drawn t.label"]);
    expect(screen(`${TABS} export const Page = () => <>{TABS.map((t) => <b key={t.key}>{tr(t.label)}</b>)}</>;`)).toEqual([]);
    expect(screen(`const STATUS = { PAID: "Paid" }; export const Page = (p) => <b>{STATUS[p.s]}</b>;`)).toEqual(["drawn STATUS[…]"]);
    expect(screen("const STATUS = { PAID: \"Paid\" }; export const Page = (p) => <b>{`${STATUS[p.s]} · ${p.name}`}</b>;")).toEqual(["drawn STATUS[…]"]);
    expect(screen(`const saying = (n) => { if (n) return "Paid"; return "Open"; }; export const Page = (p) => <b>{saying(p.n)}</b>;`)).toEqual(["drawn saying(…)"]);
  });

  it("follows them through a name they are given on the way", () => {
    const page = (label) => screen(`const STATUS = { PAID: "Paid" }; export const Page = (p) => { const label = ${label}; return <b>{label}</b>; };`);
    expect(page("STATUS[p.s]")).toEqual(["drawn STATUS[…]"]);
    // What stands before the && decides, and is not drawn.
    expect(page("STATUS[p.s] && tr(STATUS[p.s])")).toEqual([]);
    expect(page("p.s && STATUS[p.s]")).toEqual(["drawn STATUS[…]"]);
    expect(page("tr(STATUS[p.s])")).toEqual([]);
  });

  it("follows them out of a function made where they are drawn, and out of what a prop is without a value", () => {
    const page = (said) => screen(`export const Page = (p) => { const saying = (n) => (n ? "Paid" : "Open"); return <b>{${said}}</b>; };`);
    expect(page("saying(p.n)")).toEqual(["drawn saying(…)"]);
    expect(page("tr(saying(p.n))")).toEqual([]);
    const button = (label) => screen(`export const Press = ({ label = "Save" }) => <button>{${label}}</button>;`);
    expect(button("label")).toEqual(["raw Save"]);
    expect(button("tr(label)")).toEqual([]);
    expect(screen(`export const Press = ({ label = tr("Save") }) => <button>{label}</button>;`)).toEqual([]);
  });

  it("lets a function answer with a name it says needs no French", () => {
    const page = (why) => screen(`const browser = (ua) => {\n  if (!ua) return "";\n  return "Samsung Internet";${why}\n};\nexport const Page = (p) => <b>{browser(p.ua)}</b>;`);
    expect(page("")).toEqual(["label Samsung Internet", "drawn browser(…)"]);
    expect(page(" // @french:keep a product's name")).toEqual([]);
  });

  it("follows them to another file, and into the component that draws them", () => {
    const words = { "features/x/words.ts": `export const STATUS = { PAID: "Paid" };` };
    expect(screen(`import { STATUS } from "./words"; export const Page = (p) => <b>{STATUS[p.s]}</b>;`, words)).toEqual(["drawn STATUS[…]"]);
    const tabs = (label) => ({ "components/tabs.tsx": `export function Tabs({ tabs }) { return <>{tabs.map((t) => <b key={t.key}>{${label}}</b>)}</>; }` });
    const page = `import { Tabs } from "@/components/tabs"; ${TABS} export const Page = () => <Tabs tabs={TABS} />;`;
    expect(screen(page, tabs("t.label"))).toEqual(["drawn TABS.label in <Tabs>"]);
    expect(screen(page, tabs("tr(t.label)"))).toEqual([]);
  });
});

describe("the screens: a translation that does not work", () => {
  it("refuses the same text translated twice", () => {
    expect(inside(`<b>{tr(enumLabel(props.s))}</b>`)).toEqual(["twice tr(enumLabel(…))"]);
    expect(inside(`<b>{tr(countryName(props.c))}</b>`)).toEqual(["twice tr(countryName(…))"]);
    expect(inside(`<b>{enumLabel(props.s)}</b>`)).toEqual([]);
  });

  it("reads text joined with +, a small word between two tags, and the name a crash card gives", () => {
    expect(inside(`<Card title={"Delete " + props.name} />`)).toEqual(["raw Delete"]);
    expect(inside(`<b>{props.n} {props.n === 1 ? "person" : "people"}</b>`)).toEqual(["raw person", "raw people"]);
    expect(inside(`<b>or</b>`)).toEqual(["raw or"]);
    expect(inside(`<b>{props.n} kg</b>`)).toEqual([]);
    expect(inside(`<ErrorBoundary name="This screen"><b /></ErrorBoundary>`)).toEqual(["raw This screen"]);
  });

  it("reads a sentence nobody asks the French of, wherever a function writes it", () => {
    expect(inside(`<b />`, `const [note, setNote] = React.useState(null); setNote({ kind: "ok", text: "Client not found." });`)).toEqual(["raw Client not found."]);
    expect(inside(`<b />`, `const why = (e) => { if (e) return "Client not found."; return tr("Save"); };`)).toEqual(["raw Client not found."]);
    expect(screen(`const HELP = "Client not found"; export function Page(props) { return <b>{HELP}</b>; }`)).toEqual(["drawn HELP"]);
  });

  it("refuses a text translated once, while the file loads", () => {
    expect(screen(`const TABS = [{ value: "a", label: tr("Save") }]; export function Page() { return <b>{TABS.length}</b>; }`)).toEqual([`memo tr("Save")`]);
    expect(screen(`const tabs = () => [{ value: "a", label: tr("Save") }]; export function Page() { return <b>{tabs().length}</b>; }`)).toEqual([]);
    expect(screen(`export class Crash extends React.Component { render() { return <b>{tr("Save")}</b>; } }`)).toEqual([]);
    // A list turned into another while the file loads, and the app's own function that answers in the reader's language.
    expect(screen(`const VIEWS = ["a"].map((v) => ({ value: v, label: tr("Save") }));`)).toEqual([`memo tr("Save")`]);
    expect(screen(`const viewLabel = (v) => tr(v ? "Save" : "Open"); const FIRST = viewLabel("a");`)).toEqual([`memo viewLabel("a")`]);
  });

  it("knows a date's pattern and a list of fonts, and lets a useMemo hold what speaks later", () => {
    expect(screen(`const DAY = "DD MMM YYYY"; const FONT = "Inter, Segoe UI, sans-serif"; export function Page() { return <Card title={DAY} lead={FONT} />; }`)).toEqual([]);
    expect(inside(`<b>{x}</b>`, `const x = React.useMemo(() => () => toast(tr("Paid")), [props.id]);`)).toEqual([]);
  });

  it("refuses a useMemo that keeps the first language", () => {
    const memo = (deps) => inside(`<b>{x}</b>`, `const x = React.useMemo(() => props.rows.map(() => tr("Paid")), [${deps}]);`);
    expect(memo("props.rows")).toEqual([`memo tr("Paid")`]);
    expect(memo("props.rows, t")).toEqual([]);
    expect(inside(`<b>{x}</b>`, `const lang = screenLang(); const x = React.useMemo(() => trIn(lang, "Paid"), [lang]);`)).toEqual([]);
    // One made from another is made again with it.
    const chain = (deps) => inside(`<b>{y}</b>`, `const x = React.useMemo(() => [trIn(props.lang, "Paid")], [${deps}]); const y = React.useMemo(() => x.map(() => tr("Save")), [x]);`);
    expect(chain("props.lang")).toEqual([]);
    expect(chain("")).toEqual([`memo tr("Save")`]);
  });
});

describe("the screens: what is not a text to translate", () => {
  it.each([
    ["classes, addresses and codes", `<a className="flex items-center gap-2" href="/master/clients" data-testid="Row One" target="_blank" />`],
    ["classes with a choice in them", "<b className={`${`whitespace-nowrap px-2 py-1.5 text-right ${props.late ? \"text-bad\" : \"text-muted-foreground\"}`} pt-3`} />"],
    ["a product's name, a unit, a sample code", `<p title="CM-DLA-01">Praxis AI <b>kg</b> <i>WhatsApp</i></p>`],
    ["both languages written right there", `<p>{fr ? "Bonjour à tous" : "Hello everyone"}</p>`],
    ["the same, by the language's code", `<p>{lang === "fr" ? "Bonjour à tous" : "Hello everyone"}</p>`],
    ["a formatted amount", `<p>{money(props.total)}</p>`],
  ])("%s", (_, jsx) => {
    expect(inside(jsx)).toEqual([]);
  });

  it("still asks for the French of a tr() that depends on a language", () => {
    expect(inside(`<p>{props.language === "fr" ? tr("Save") : tr("The site is in English only")}</p>`)).toEqual(["missing The site is in English only"]);
  });

  it("leaves a request, a log and a comparison alone", () => {
    expect(inside(`<b />`, `fetch("/x", { headers: { Authorization: "Bearer " + props.token } }); console.warn("No such row"); if (props.tab === "Bank Details") return null;`)).toEqual([]);
  });

  it("leaves a constant that says which language it holds", () => {
    expect(screen(`const NOTES_FR = ["Payé à la livraison"]; const WORDS = { en: { hi: "Hello there" }, fr: { hi: "Bonjour à vous" } }; const A = [{ label: "Hello there", label_fr: "Bonjour à vous" }];`)).toEqual([]);
  });

  it("believes a reason given on the line above, and over a whole constant", () => {
    expect(screen(`export const Page = () => (\n  // @french:keep a sample\n  <Field placeholder="Ets Fotso and Sons" />\n);`)).toEqual([]);
    expect(screen(`// @french:keep sent to the AI, not to a person\nconst ASKS = {\n  a: "Write it again",\n  b: "Make it shorter",\n};`)).toEqual([]);
    // Without a reason it is not believed.
    expect(screen(`// @french:keep\nconst ASKS = {\n  a: "Write it again",\n};`)).toEqual(["label Write it again"]);
  });
});

describe("what the server says", () => {
  /** What has no French in one server file, or in a shared rule. */
  const server = (source, file = "src/modules/x/x.service.js", more = {}) => {
    const sources = { [path.join(ROOT, file)]: source };
    for (const [other, text] of Object.entries(more)) sources[path.join(ROOT, other)] = text;
    return scanServer({ root: ROOT, french: FRENCH, sources }).map((f) => f.text);
  };
  const fails = (message) => server(`throw new AppError("X", ${message}, 409);`);

  it("finds an error's sentence, with its full stop or without", () => {
    expect(fails(`"Client not found."`)).toEqual([]);
    expect(fails(`"Supplier not found"`)).toEqual(["Supplier not found"]);
  });

  it("knows a sentence by the words around its values, whatever they are called", () => {
    expect(fails("`Client ${row.client_code} is on hold`")).toEqual([]);
    expect(fails("`Supplier ${row.code} is on hold`")).toEqual(["Supplier {{code}} is on hold"]);
  });

  it("never takes the end of another sentence for a value: a screen would not", () => {
    const words = { Holiday: "Jour férié", "Not found": "Introuvable", Due: "Dû", "Holiday {{name}}": "Jour férié : {{name}}", "Follow-up {{n}}": "Action {{n}}" };
    const left = (message) => scanServer({
      root: ROOT,
      french: frenchOf(readDictionary(dictionary(words))),
      sources: { [path.join(ROOT, "src/modules/x/x.service.js")]: `throw new AppError("X", ${message}, 409);` },
    }).map((f) => f.text);
    // Seven letters and a small one: a name starts with a capital.
    expect(left(`"Holiday not found"`)).toEqual(["Holiday not found"]);
    expect(left(`"Holiday Labour Day"`)).toEqual(["Holiday Labour Day"]);
    expect(left("`Holiday ${row.name}`")).toEqual([]);
    // A count is a number.
    expect(left(`"Follow-up due"`)).toEqual(["Follow-up due"]);
    expect(left(`"Follow-up 3"`)).toEqual([]);
  });

  it("reads a choice inside a sentence as two sentences", () => {
    expect(fails("`${rows.length} file${rows.length === 1 ? \"\" : \"s\"}`")).toEqual([]);
    expect(fails("`${rows.length} line${rows.length === 1 ? \"\" : \"s\"} left`")).toEqual(["{{n}} line left", "{{n}} lines left"]);
  });

  it("reads what a sentence says when a value is missing, and what it says when it is there", () => {
    expect(fails("`A filing cannot be set to ${status || \"(nothing)\"} by hand.`")).toEqual([
      "A filing cannot be set to (nothing) by hand.",
      "A filing cannot be set to {{status}} by hand.",
    ]);
  });

  it("follows a helper to the words its callers give it", () => {
    const helper = { "src/utils/x.js": "const notFound = (what) => new AppError(\"NOT_FOUND\", `${what} not found`, 404); module.exports = { notFound };" };
    expect(server(`const { notFound } = require("../../utils/x"); throw notFound("Client"); throw notFound("Bank account");`, "src/modules/x/x.service.js", helper))
      .toEqual(expect.arrayContaining(["Bank account"]));
  });

  it("reads the message of a form's rule, and a message a rule answers with", () => {
    const shared = (source) => server(source, "packages/shared/schemas/x.js");
    expect(shared(`z.string().min(1, "Choose a bank.");`)).toEqual(["Choose a bank."]);
    expect(shared(`z.string({ error: "Give it a name." });`)).toEqual(["Give it a name."]);
    expect(shared(`ctx.addIssue({ message: "The end is before the start." });`)).toEqual(["The end is before the start."]);
  });

  it("reads the lines of a list of warnings, a reason that is a sentence, and an error given its status in one go", () => {
    expect(server("const warnings = []; warnings.push(`Row ${row.n} has no name`);")).toEqual(["Row {{n}} has no name"]);
    expect(server(`const a = { ok: false, reason: "The requester has no line manager." };`)).toEqual(["The requester has no line manager."]);
    expect(server(`const a = { ok: false, reason: "no realm" }; seen.push("Not said to anybody");`)).toEqual([]);
    expect(server(`throw Object.assign(new Error("The file is empty."), { status: 422 });`)).toEqual(["The file is empty."]);
    expect(server(`const e = new Error("The file is too big."); e.statusCode = 413; throw e;`)).toEqual(["The file is too big."]);
    expect(server(`throw Object.assign(new Error("The database is away."), { status: 503 });`)).toEqual([]);
  });

  it("puts a box's own mistake together from the box and the mistake", () => {
    const words = { Email: "Adresse e-mail", "Invalid email address": "Adresse invalide", "Row {{n}} has no name": "La ligne {{n}} n'a pas de nom" };
    const left = (message) => scanServer({
      root: ROOT,
      french: frenchOf(readDictionary(dictionary(words))),
      sources: { [path.join(ROOT, "src/modules/x/x.service.js")]: `throw new AppError("X", ${message}, 422);` },
    }).map((f) => f.text);
    expect(left(`"Email: invalid email address"`)).toEqual([]);
    // Neither a box nobody named nor a mistake nobody translated is taken for one.
    expect(left(`"Phone: invalid email address"`)).toEqual(["Phone: invalid email address"]);
    expect(left(`"Email: already in use"`)).toEqual(["Email: already in use"]);
  });

  it("tells a value from the words the server chose to put in its place", () => {
    // A helper that answers "" or a day leaves one gap; a choice between two endings is two sentences.
    expect(server("const dmy = (d) => (d ? `${d.day}/${d.month}` : \"\"); throw new AppError(\"X\", `They started on ${dmy(row.at)}`, 422);")).toEqual(["They started on {{at}}"]);
    expect(fails("`It was declined${note ? `: ${note}` : \".\"}`")).toEqual(["It was declined: {{note}}", "It was declined."]);
  });

  it("names the file it cannot read", () => {
    expect(() => server("const = 1;")).toThrow(/x\.service\.js/);
  });

  it("leaves alone what is written in both languages, logged, or meant for a developer", () => {
    expect(server(`const a = { message: "It is late", message_fr: "C'est en retard" };`)).toEqual([]);
    expect(server(`logger.warn({ message: "It went wrong again" });`)).toEqual([]);
    expect(fails(`"survivor_id is required"`)).toEqual([]);
  });
});

describe("what an alert says", () => {
  const WORDS = {
    "New lead": "Nouveau prospect", "Legal Name": "Raison sociale", "Role changed": "Rôle modifié", Invoice_record: "facture", Supplier_change: "modification du fournisseur",
    "From {{who}}": "De {{who}}", "A file to review": "Un fichier à vérifier",
    "{{record}} is late.": "En retard : {{record}}.", "It is late.": "En retard.", "Still required: {{list}}.": "Encore obligatoire : {{list}}.",
    "Passed on to {{holder}}.": "Transmis à {{holder}}.", "It was declined: {{typed}}": "Refusé : {{typed}}", "Security: {{event}}": "Sécurité : {{event}}",
    "{{name}} sent {{n}} documents": "{{name}} a envoyé {{n}} documents",
    "{{event}} on {{record}}": "{{event}} : {{record}}", "{{stage}} is late": "{{stage}} est en retard",
  };
  const french = frenchOf(readDictionary(dictionary(WORDS)));
  const server = (source, file = "src/modules/x/x.service.js") => scanServer({ root: ROOT, french, sources: { [path.join(ROOT, file)]: source } }).map((f) => f.text);
  const alert = (title, body) => server(`notify(client, { eventTypeKey: "x.y", title: ${title}, body: ${body} });`);

  it("leaves alone the French it is kept with, and still reads the English beside it", () => {
    const kept = (fr) => server(`notify(client, { eventTypeKey: "x.y", title: "New enquiry", body: "It is late.", fr: ${fr} });`);
    expect(kept(`{ title: "Nouvelle demande", body: "Elle est en retard." }`)).toEqual(["New enquiry"]);
    expect(kept(`words || (late ? { title: "Nouvelle demande", body: "Elle est en retard." } : null)`)).toEqual(["New enquiry"]);
  });

  it("needs the French of its title and of its line", () => {
    expect(alert(`"New lead"`, "`From ${row.name}`")).toEqual([]);
    expect(alert(`"New enquiry"`, "`Sent by ${row.name}`")).toEqual(["New enquiry", "Sent by {{name}}"]);
    // However it is sent: by a function of its own, or as the two words a helper answers with.
    expect(server(`tell(client, { userId, title: "New enquiry", body: "Call them back" });`)).toEqual(["New enquiry", "Call them back"]);
    expect(server(`const words = (row) => ({ title: "New enquiry", body: \`Sent by \${row.name}\` });`)).toEqual(["New enquiry", "Sent by {{name}}"]);
    // An answer with a title is not an alert.
    expect(server(`return { title: "New enquiry", total: 3 };`)).toEqual([]);
  });

  it("is read part by part, and sentence by sentence", () => {
    expect(alert(`"New lead"`, "[\"A file to review\", who && `From ${who}`].filter(Boolean).join(\" · \")")).toEqual([]);
    expect(alert(`"New lead"`, "[\"A file to sign\", who && `From ${who}`].filter(Boolean).join(\" · \")")).toEqual(["A file to sign"]);
    expect(alert(`"New lead"`, "`${described} It is late.`")).toEqual([]);
    expect(alert(`"New lead"`, "`It is late. It is very late.`")).toEqual(["It is late. It is very late."]);
  });

  it("puts in each gap what the bell puts there", () => {
    // A record: its kind, then what it is called.
    expect(alert(`"New lead"`, "`Invoice ${row.number}, ${row.client} is late.`")).toEqual([]);
    expect(alert(`"New lead"`, "`${what} is late.`")).toEqual([]);
    expect(alert(`"New lead"`, "`Lorry ${row.plate} is late.`")).toEqual(["Lorry {{plate}} is late."]);
    // The app's own words, which need their French.
    expect(alert(`"New lead"`, "`Still required: ${labels.join(\", \")}.`")).toEqual([]);
    expect(alert(`"New lead"`, `"Still required: Legal name, Lorry."`)).toEqual(["Still required: Legal name, Lorry."]);
    expect(alert(`"New lead"`, `"Security: Lorry changed"`)).toEqual(["Security: Lorry changed"]);
    // Another sentence of the dictionary, gap and all, is not a word.
    expect(alert(`"New lead"`, "`${stage} is late on invoice ${row.number}`")).toEqual(["{{stage}} is late on invoice {{number}}"]);
    // Somebody, or a role; what somebody typed.
    expect(alert(`"New lead"`, "`Passed on to ${role ? `the ${role}` : person}.`")).toEqual([]);
    expect(alert(`"New lead"`, "`It was declined: ${note}`")).toEqual([]);
    // A count is a number, never a name.
    expect(alert(`"New lead"`, "`${row.name} sent ${row.label} documents`")).toEqual(["{{name}} sent {{label}} documents"]);
  });

  it("names a record, a decision and a change by words that have their French", () => {
    const record = (noun) => server(`const REGISTRY = { x: { noun: "${noun}", from: "x t", pk: "t.id" } };`);
    expect(record("Invoice")).toEqual([]);
    expect(record("Lorry")).toEqual(["Lorry_record"]);
    expect(server(`decisions.open(client, { entityRef: ref, moduleKey: "MOD-01", label: "Lorry" });`)).toEqual(["Lorry_record"]);
    expect(server(`const KINDS = { S: { noun: "Supplier", table: "supplier_master", pk: "id" }, L: { noun: "Lorry", table: "lorry", pk: "id" } };`)).toEqual(["Lorry_change"]);
    // A table of document types has a label too, for a screen of its own.
    expect(server(`const TYPES = { x: { label: "Lorry", module: "x/y", moduleKey: "MOD-01" } };`)).toEqual([]);
  });
});

describe("the statuses a migration adds", () => {
  const FILE = "migrations/tenant/0001_x.sql";
  const french = frenchOf(readDictionary(dictionary({ Paid: "Payé", Open_state: "Ouvert", "Part Paid": "Payé en partie" })));
  const statuses = (sql, more = {}) => {
    const sources = Object.fromEntries(Object.entries({ [FILE]: sql, ...more }).map(([file, text]) => [path.join(ROOT, file), text]));
    return scanStatuses({ root: ROOT, french, sources }).map((f) => `${f.file}:${f.line} ${f.text}`);
  };

  it("need the French of their words, as a screen spells them", () => {
    expect(statuses("CREATE TABLE x (\n  status text CHECK (status IN ('PAID', 'OPEN', 'PART_PAID', 'OK')),\n  kind text CHECK (kind IN ('LORRY'))\n);")).toEqual([]);
    expect(statuses("CREATE TABLE x (\n  -- DRIVING was one once\n  pay_state text CHECK (pay_state = ANY (ARRAY['PAID',\n    'ON_THE_ROAD']))\n);")).toEqual([`${FILE}:4 On the road`]);
  });

  it("are read wherever they stand in the check, and however the column is written", () => {
    expect(statuses("ALTER TABLE x ADD CHECK (avl_status IS NULL OR avl_status IN\n  ('PAID','LOST'));")).toEqual([`${FILE}:2 Lost`]);
    expect(statuses("ALTER TABLE x ADD CHECK (((\"status\")::text = ANY (ARRAY['PAID'::text,'LOST'::text])));")).toEqual([`${FILE}:1 Lost`]);
    expect(statuses("ALTER TABLE x ADD CHECK (length(code) > 2 AND stage IN ('LOST'));")).toEqual([`${FILE}:1 Lost`]);
    // A rule about a status is not the list of them, and neither is one outside a CHECK.
    expect(statuses("ALTER TABLE x ADD CHECK (status NOT IN ('LOST'));\nUPDATE x SET y = 1 WHERE status IN ('LOST');")).toEqual([]);
  });

  it("are named once, where they first appear", () => {
    const again = { "migrations/tenant/0002_x.sql": "ALTER TABLE x ADD CHECK (status IN ('PAID','LOST','FOUND'));" };
    expect(statuses("ALTER TABLE x ADD CHECK (status IN ('PAID','LOST'));", again)).toEqual([`${FILE}:1 Lost`, "migrations/tenant/0002_x.sql:1 Found"]);
  });

  it("are believed when the line says why it needs none", () => {
    expect(statuses("ALTER TABLE x ADD CHECK (status IN (\n  -- @french:keep the platform console reads it\n  'LOST'));")).toEqual([]);
  });

  it("are all in French today", () => {
    expect(scanStatuses({ root: ROOT, french: frenchOf(readDictionary()) })).toEqual([]);
    expect(scanStatuses({ root: ROOT, french }).length).toBeGreaterThan(150);
  });
});

describe("what is wrong with one French text", () => {
  const says = (english, french) => wrongWith(english, french);

  it("accepts a right one", () => {
    expect(says("Expires on {{date}}: renew it.", "Expire le {{date}} : renouvelez-le.")).toBeNull();
    expect(says("Praxis LS", "Praxis LS")).toBeNull();
    expect(says("Go to https://praxisls.com/help", "Allez sur https://praxisls.com/help")).toBeNull();
    // How a program calls the value tells the reader nothing.
    expect(says("Expected string, received {{got}}", "Un texte est attendu")).toBeNull();
  });

  it.each([
    ["a value lost", "Paid on {{date}}", "Payé", /\{\{date\}\} is lost/],
    ["a value nobody gives", "Paid", "Payé le {{date}}", /not in the English/],
    ["the English copied over", "Save the changes for good", "Save the changes for good", /English copied over/],
    ["no space before a colon", "Total: {{n}}", "Total: {{n}}", /space before/],
    ["no space before a question mark", "Sure?", "Sûr?", /space before/],
    ["quotation marks shut on their words", "Press “Save”.", "Cliquez sur «Enregistrer».", /after « and before »/],
    ["a no-break space typed by hand", "Total: 3", "Total\u202f: 3", /ordinary space/],
    ["a word settled otherwise", "Operations file", "Dossier d'exploitation", /dossier d'opérations/],
    ["the English name of something that has a French one", "Praxis AI", "Praxis AI", /IA Praxis/],
    ["a person called tu", "Your files", "Toi et tes dossiers", /never says tu/],
  ])("%s", (_, english, french, why) => {
    expect(says(english, french)).toMatch(why);
  });
});

describe("writing pairs into the dictionary", () => {
  it("writes both halves, corrects a line in place, and leaves the rest as it is", () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "french-")), "dict.ts");
    const source = `export const en = {\n  strings: {\n    "Paid": "Paid",\n  },\n  nav: {\n    "Approvals": "Approvals",\n  },\n} as const;\n\nexport const fr: Dict = {\n  strings: {\n    "Paid": "Paye",\n  },\n  nav: {\n    "Approvals": "Approbations",\n  },\n};\n`;
    fs.writeFileSync(file, source);
    try {
      expect(addPairs({ Paid: "Payé", Open_state: "Ouvert" }, { file })).toMatchObject({ added: ["Open_state"], changed: ["Paid"], same: 0 });
      const { en, fr } = readDictionary(fs.readFileSync(file, "utf8"));
      const words = (half) => Object.fromEntries([...half.strings.entries].map(([k, e]) => [k, e.value]));
      // To an English reader "Open_state" is "Open".
      expect(words(en)).toEqual({ Paid: "Paid", Open_state: "Open" });
      expect(words(fr)).toEqual({ Paid: "Payé", Open_state: "Ouvert" });
      // Whatever follows the _, all of it: the button once read "Delete_hidden".
      addPairs({ Delete_hidden_field: "Ne plus masquer", CONDITIONALLY_REQUIRED_cell: "Requis selon le cas" }, { file });
      expect(words(readDictionary(fs.readFileSync(file, "utf8")).en)).toMatchObject({ Delete_hidden_field: "Delete", CONDITIONALLY_REQUIRED_cell: "CONDITIONALLY_REQUIRED" });
      addPairs({ Users: "Utilisateurs" }, { file, section: "nav" });
      expect(readDictionary(fs.readFileSync(file, "utf8")).fr.nav.entries.get("Users").value).toBe("Utilisateurs");
      expect(addPairs({ Paid: "Payé" }, { file })).toMatchObject({ added: [], changed: [], same: 1 });
      expect(() => addPairs({ Late: " " }, { file })).toThrow(/No French/);
      // The name of a column is not a meaning.
      addPairs({ "The key is client_id": "La clé est client_id" }, { file });
      expect(words(readDictionary(fs.readFileSync(file, "utf8")).en)["The key is client_id"]).toBe("The key is client_id");
    } finally {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
  });
});

describe("two branches that add French at the same time", () => {
  it("write in different places, so their work merges by itself", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "french-"));
    try {
      const at = (name) => path.join(dir, name);
      const words = ["Add", "Bank", "Client", "Date", "Entity", "File"];
      const half = (name) => `export const ${name} = {\n  strings: {\n${words.map((w) => `    "${w}": "${w}",\n`).join("")}  },\n  nav: {\n    "Users": "Users",\n  },\n};\n`;
      for (const name of ["base.ts", "one.ts", "two.ts"]) fs.writeFileSync(at(name), half("en") + half("fr"));
      addPairs({ "Bank Account": "Compte bancaire", "Bank Name": "Nom de la banque", Zone: "Zone" }, { file: at("one.ts") });
      addPairs({ "Entity Name": "Nom de l'entité", "Date of Birth": "Date de naissance" }, { file: at("two.ts") });
      const merged = execFileSync("git", ["merge-file", "-p", at("one.ts"), at("base.ts"), at("two.ts")], { encoding: "utf8" });
      const { en, fr } = readDictionary(merged);
      expect([...fr.strings.entries.keys()]).toEqual(["Add", "Bank", "Bank Account", "Bank Name", "Client", "Date", "Date of Birth", "Entity", "Entity Name", "File", "Zone"]);
      expect([...en.strings.entries.keys()]).toEqual([...fr.strings.entries.keys()]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the list of old gaps", () => {
  const A = "client/src/a.tsx";
  const B = "client/src/b.tsx";
  const found = (file, ...texts) => texts.map((text) => ({ file, rule: "raw", line: 1, text }));
  const there = (...files) => (file) => files.includes(file);

  it("blocks a text that is not on it, and only that one", () => {
    expect(newOnes(found(A, "Old", "New"), { [A]: ["Old"] }, there(A)).map((f) => f.text)).toEqual(["New"]);
    // On the list for another screen is not on the list for this one.
    expect(newOnes(found(B, "Old"), { [A]: ["Old"] }, there(A, B))).toHaveLength(1);
  });

  it("follows a file that was moved or split", () => {
    expect(newOnes(found(B, "Old"), { [A]: ["Old"] }, there(B))).toEqual([]);
  });

  it("only gets shorter", () => {
    expect(shorter(found(A, "Old", "New"), { [A]: ["Old", "Done"] }, there(A))).toEqual({ [A]: ["Old"] });
    expect(grown({ [A]: ["Old", "Sneaked in"] }, { [A]: ["Old"] }, there(A))).toEqual([[A, "Sneaked in"]]);
    // A line may follow its file, and never appear in a second one because another screen has it.
    expect(grown({ [B]: ["Old"] }, { [A]: ["Old"] }, there(B))).toEqual([]);
    expect(grown({ [A]: ["Old"], [B]: ["Old"] }, { [A]: ["Old"] }, there(A, B))).toEqual([[B, "Old"]]);
  });

  it("tells two long texts apart that start the same", () => {
    const start = "A client on hold keeps its open files and receives no new one until somebody ";
    expect(listed(`${start}lifts it.`)).not.toBe(listed(`${start}pays.`));
    expect(listed("Short enough")).toBe("Short enough");
  });
});

describe("the names Praxis ships", () => {
  it("translates every role the seed creates, by the name it creates it with", () => {
    const seed = fs.readFileSync(path.join(ROOT, "migrations/seeds/9020_seed_rbac_events.sql"), "utf8");
    const roles = [.../INSERT INTO role [^;]+;/.exec(seed)[0].matchAll(/\('[A-Z_]+','([^']+)'/g)].map((m) => m[1]);
    const names = fs.readFileSync(path.join(ROOT, "client/src/lib/names.ts"), "utf8");
    const shipped = [.../SHIPPED_ROLES[^[]+\[([^\]]+)\]/.exec(names)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(roles).toHaveLength(11);
    expect(shipped.sort()).toEqual(roles.sort());
  });
});
