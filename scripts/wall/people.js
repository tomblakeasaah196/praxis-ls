/**
 * The invented people of the check, and every fact about them somebody must
 * not see. No real name or company: this repository is public.
 *
 * Every word and number below exists nowhere else, so finding one in an answer
 * is proof, not a guess. Two companies: A and B.
 */
"use strict";

const SOUNDS = ["zor", "vix", "kel", "dru", "bax", "quo", "mez", "tol", "fyr", "gan"];
const word = (n) => {
  // A hundred words, then a hundred others: the middle letter says which.
  const w = `${SOUNDS[n % 10]}${SOUNDS[Math.floor(n / 10) % 10]}${n < 100 ? "x" : "w"}${SOUNDS[(n * 7 + 3) % 10]}`;
  return w[0].toUpperCase() + w.slice(1);
};

const COMPANIES = {
  a: { code: "WCA-LTD", name: "Wallcheck Alpha Limited", country: "CM" },
  b: { code: "WCB-UG", name: "Wallcheck Beta UG", country: "DE" },
};

/**
 * key, company, role of the login (null: a staff record without an account),
 * and whether this person signs in to walk the app.
 *
 * `superB` is beyond what was asked: the wall holds in both directions, and a
 * mail-and-chat-only person reaches too few screens to prove the second one.
 */
const CAST = [
  { key: "ceoA", side: "a", role: "CEO", department: "Management", reader: true },
  { key: "superA", side: "a", role: "SUPER_ADMIN", department: "Management", reader: true },
  { key: "financeA", side: "a", role: "FINANCE", department: "Finance", reader: true },
  { key: "opsA", side: "a", role: "OPERATIONS", department: "Operations", reader: true },
  { key: "hrA", side: "a", role: "HR", department: "Human Resources", reader: true },
  { key: "staffA", side: "a", role: "SALES", department: "Sales" },
  { key: "ceoB", side: "b", role: "CEO", department: "Management", reader: true },
  { key: "superB", side: "b", role: "SUPER_ADMIN", department: "Management", reader: true },
  { key: "mailB", side: "b", role: "WALL_MAIL_CHAT", department: "Operations", reader: true },
  { key: "hrB", side: "b", role: "HR", department: "Human Resources" },
  { key: "paperB", side: "b", role: null, department: "Operations" },
];

/** One person, with everything the staff record can hold. */
function person(c, i) {
  const n = i * 9 + 1;
  const [given, family, maiden, father, mother, contact, town, street] = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => word(n + k));
  const nine = (k) => String(690000000 + i * 1000003 + k * 70001).padStart(9, "0");
  const digits = (k, len) => String((i + 3) * 7919 * 104729 + k * 15485863).padStart(len, "7").slice(-len);
  return {
    ...c,
    index: i,
    is_ceo: c.role === "CEO",
    given, family,
    full_name: `${given} ${family}`,
    username: `${given}.${family}`.toLowerCase(),
    email: `${given}.${family}@wallcheck-${c.side}.test`.toLowerCase(),
    personal_email: `${family}.home@${given}.test`.toLowerCase(),
    maiden_name: maiden,
    father_name: father,
    mother_name: mother,
    emergency_contact_name: contact,
    place_of_birth: town,
    residence_address: `12 ${street} Street`,
    phone_desk: `+237${nine(1)}`,
    phone_mobile: `+237${nine(2)}`,
    phone_whatsapp: `+237${nine(3)}`,
    emergency_contact_phone: `+237${nine(4)}`,
    staff_no: `WX${c.side.toUpperCase()}${digits(1, 6)}`,
    cnps_number: `CN${digits(2, 9)}`,
    niu: `NI${digits(3, 10)}`,
    id_document_number: `ID${digits(4, 9)}`,
    account_number: `BK${digits(5, 11)}`,
    iban: `CM21${digits(6, 14)}`,
    base_salary: 1300000 + i * 70117,
    date_of_birth: `19${60 + i}-0${1 + (i % 9)}-1${i % 10}`,
  };
}

const PEOPLE = CAST.map(person);
const byKey = Object.fromEntries(PEOPLE.map((p) => [p.key, p]));

/**
 * What may be known of a CEO by the other company: who they are and how to
 * write to them at work. Their pay, papers and private life stay hidden.
 */
const IDENTITY = new Set(["name", "work email"]);

/** Every fact of one person, as { kind, text }. */
function factsOf(p) {
  const f = (kind, ...texts) => texts.map((text) => ({ kind, text: String(text) }));
  return [
    ...f("name", p.given, p.family),
    ...f("work email", p.email, p.username),
    ...f("private email", p.personal_email),
    ...f("phone", p.phone_desk, p.phone_mobile, p.phone_whatsapp, p.emergency_contact_phone),
    ...f("staff number", p.staff_no),
    ...f("identity paper", p.cnps_number, p.niu, p.id_document_number),
    ...f("bank details", p.account_number, p.iban),
    ...f("salary", p.base_salary),
    ...f("family", p.maiden_name, p.father_name, p.mother_name, p.emergency_contact_name),
    ...f("home", p.place_of_birth, p.residence_address.split(" ")[1]),
    ...f("date of birth", p.date_of_birth, p.date_of_birth.split("-").reverse().join("/")),
  ];
}

/** Which facts of `p` a reader must never meet. A CEO crosses the wall. */
function hiddenFrom(reader, p) {
  if (reader.is_ceo || reader.side === p.side) return [];
  return factsOf(p).filter((f) => !(p.is_ceo && IDENTITY.has(f.kind)));
}

module.exports = { COMPANIES, CAST, PEOPLE, byKey, person, factsOf, hiddenFrom, IDENTITY, word };
