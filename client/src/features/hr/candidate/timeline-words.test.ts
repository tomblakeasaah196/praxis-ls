import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "@/lib/i18n";
import { timelineText } from "./timeline-words";

/** Each sentence the server writes today, so a reworded one shows up here. */
const STORED = [
  "Moved from Applied to Shortlisted",
  "Moved from Interviewed to Rejected: no forklift ticket",
  "Applied for Quay Supervisor (careers)",
  "Sent an open application",
  "Put forward for Quay Supervisor from the talent pool",
  "Added to Quay Supervisor by hand",
  "Note: Speaks Ewondo",
  "Mentioned A Colleague",
  "Follow-up set: Call back",
  "Contact details changed",
  "Interview scheduled with A Colleague",
  "Interview scheduled",
  "Interview rescheduled",
  "Interview details changed",
  "Interview held",
  "Interview cancelled",
  "Interview reinstated",
  "Interview feedback: NO_HIRE (2.5/5)",
  "Document added: Diploma",
  "Document removed: Diploma",
  "Documents requested: Diploma, References",
  "Document request cancelled",
  "A Candidate sent Diploma",
  "All requested documents received",
  "Automatic email sent: application received",
  "Scored by AI: 82% match",
];

afterEach(() => setLang("en"));

describe("the candidate timeline speaks the reader's language", () => {
  it("says every line the server stores in French", () => {
    setLang("fr");
    for (const line of STORED) expect(timelineText(line), line).not.toBe(line);
    expect(timelineText("Moved from Applied to Hired")).toBe("Passé de Candidature à Embauché");
  });

  it("keeps what people wrote, and shows a line it does not know as it is", () => {
    setLang("fr");
    expect(timelineText("Moved from Interviewed to Rejected: no forklift ticket")).toContain("no forklift ticket");
    expect(timelineText("Something new")).toBe("Something new");
  });

  it("never shows the code of a verdict", () => {
    expect(timelineText("Interview feedback: NO_HIRE (2.5/5)")).toBe("Interview feedback: No Hire (2.5/5)");
  });
});
