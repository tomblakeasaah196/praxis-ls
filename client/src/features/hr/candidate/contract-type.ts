/** The words for each type an employee record holds. */
export const CONTRACT_TYPE_LABEL: Record<string, string> = {
  CDI: "CDI, permanent",
  CDD: "CDD, fixed term",
  STAGE: "Internship",
  INTERIM: "Agency Worker",
  CONSULTANT: "Consultant",
  TEMPORARY: "Temporary",
};

/** The contract an advert's wording points to. An advert says "Full-time" or
 *  "Internship"; an employee record holds the legal type. Somebody still
 *  chooses: this only fills the box with the likely answer. */
export function contractTypeOf(advert?: string | null): string {
  const s = String(advert || "").toLowerCase();
  if (/intern|stage/.test(s)) return "STAGE";
  if (/tempor/.test(s)) return "TEMPORARY";
  if (/consult|freelance/.test(s)) return "CONSULTANT";
  if (/contract|fixed|cdd/.test(s)) return "CDD";
  return "CDI";
}
