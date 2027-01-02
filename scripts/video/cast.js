"use strict";
/**
 * The people a training video is filmed as (doc/TRAINING_VIDEOS.md §3).
 *
 * Every one of them is invented. No member of a tenant's real staff is the subject of a
 * demonstration, so a video can be shown to anyone and a person's name on screen is never a
 * decision somebody has to defend. They live on the filming copy's LIVE side (a login needs an
 * employee) and, because the product copies every live employee into TEST, they are in TEST too.
 *
 * Keys are what a scene names (`as: "nadege"`); the rest is the profile the ground gives them.
 * Add people here, never in a scene, so the next video meets the same colleagues.
 *
 * The domain is `.test`, which can never reach a real mailbox.
 */
const DOMAIN = "smartls.test";

const CAST = Object.freeze({
  patrick: {
    full_name: "Patrick Etoundi",
    job_title: "Managing Director",
    department: "Management",
    roles: ["CEO"],
    reports_to: null,
    hired_on: "2018-03-01",
    mobile: "+237 677 10 20 30",
    place_of_work: "Douala, Akwa",
    gender: "MALE", civility: "MR",
  },
  nadege: {
    full_name: "Nadège Tchouameni",
    job_title: "Operations Manager",
    department: "Operations",
    roles: ["MANAGEMENT", "OPERATIONS"],
    reports_to: "patrick",
    hired_on: "2026-11-02",
    mobile: "+237 699 45 12 87",
    place_of_work: "Douala, Akwa",
    gender: "FEMALE", civility: "MS",
  },
  brice: {
    full_name: "Brice Mbarga",
    job_title: "Import Operations Lead",
    department: "Operations",
    roles: ["OPERATIONS"],
    reports_to: "nadege",
    hired_on: "2021-06-14",
    mobile: "+237 677 88 31 02",
    place_of_work: "Douala Port",
    gender: "MALE", civility: "MR",
  },
  carine: {
    full_name: "Carine Fokou",
    job_title: "Export Operations Lead",
    department: "Operations",
    roles: ["OPERATIONS"],
    reports_to: "nadege",
    hired_on: "2022-01-10",
    mobile: "+237 691 27 64 15",
    place_of_work: "Douala Port",
    gender: "FEMALE", civility: "MS",
  },
  serge: {
    full_name: "Serge Ndzana",
    job_title: "Finance Manager",
    department: "Finance",
    roles: ["FINANCE"],
    reports_to: "patrick",
    hired_on: "2019-09-02",
    mobile: "+237 655 73 90 44",
    place_of_work: "Douala, Akwa",
    gender: "MALE", civility: "MR",
  },
  // The administrator (Smart Comms chapter, 09/12/2026): Company Mail needs Approve on Mail, which no
  // shipped role carries, so the ground gives her that as her own extra access, as a tenant would.
  josiane: {
    full_name: "Josiane Ekambi",
    job_title: "Systems Administrator",
    department: "Administration",
    roles: ["SUPER_ADMIN"],
    reports_to: "patrick",
    hired_on: "2020-02-03",
    mobile: "+237 670 52 18 66",
    place_of_work: "Douala, Akwa",
    gender: "FEMALE", civility: "MS",
  },
  // The salesperson (Master Data parties chapter, 15/12/2026): SALES is the one shipped role that may
  // create a client but not a supplier, so the chapter shows both sides of that line on her. Sales & CRM
  // films her next.
  arlette: {
    full_name: "Arlette Nkoulou",
    job_title: "Business Development Executive",
    department: "Sales",
    roles: ["SALES"],
    reports_to: "patrick",
    hired_on: "2023-04-17",
    mobile: "+237 696 34 58 21",
    place_of_work: "Douala, Akwa",
    gender: "FEMALE", civility: "MS",
  },
  // The accountant (Library chapter, 15/12/2026, decision D3): ACCOUNTANT holds delete on Suppliers and
  // Corporate Entities but not on Clients or the Library, so her Trash holds only those papers. The Finance
  // chapters film her next.
  lydie: {
    full_name: "Lydie Abena",
    job_title: "Accountant",
    department: "Finance",
    roles: ["ACCOUNTANT"],
    reports_to: "serge",
    hired_on: "2022-09-05",
    mobile: "+237 677 39 52 84",
    place_of_work: "Douala, Akwa",
    gender: "FEMALE", civility: "MS",
  },
  // The HR manager (People & HR chapters, 22/12/2026): HUMAN RESOURCES holds every right in People & HR (15683)
  // and nothing in Control, which is what those chapters describe, so they are pictured as her.
  clarisse: {
    full_name: "Clarisse Moukouri",
    job_title: "Human Resources Manager",
    department: "Human Resources",
    roles: ["HR"],
    reports_to: "patrick",
    hired_on: "2021-02-01",
    mobile: "+237 698 60 33 71",
    place_of_work: "Douala, Akwa",
    gender: "FEMALE", civility: "MS",
  },
  // The buyer (Procurement chapter, 02/01/2027): PROCUREMENT is the one shipped role that may make a purchase
  // request, an order and a goods received note without approving any of them, so the chapter is tested as him.
  gaston: {
    full_name: "Gaston Ebongue",
    job_title: "Procurement Officer",
    department: "Administration",
    roles: ["PROCUREMENT"],
    reports_to: "patrick",
    hired_on: "2022-05-16",
    mobile: "+237 677 24 86 09",
    place_of_work: "Douala, Akwa",
    gender: "MALE", civility: "MR",
  },
});

/** An email as the ground makes it: nadege.tchouameni@smartls.test (accents dropped). */
const emailOf = (key) => {
  const plain = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z]+/g, "");
  const [first, ...rest] = CAST[key].full_name.split(" ");
  return `${plain(first)}.${plain(rest.join(" "))}@${DOMAIN}`;
};

module.exports = { CAST, DOMAIN, emailOf };
