/** Where a procedure lives, and who it speaks to. */
export const PROCEDURES_LIST = "/hr/training?view=procedures";
export const procedurePath = (id: string): string => `/hr/training/procedures/${encodeURIComponent(id)}`;

export const SCOPE_LABEL: Record<string, string> = {
  COMPANY: "All Staff",
  DEPARTMENT: "One Department",
  OPERATIONS: "Whoever Performs the Task",
};

/** The steps somebody typed, one a line. */
export const stepLines = (text: string) =>
  text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
