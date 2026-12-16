/**
 * A clock-in's place, as street and city (ATT-04).
 *
 * Since 16/12/2026 the server stores a new punch's place as "street, city".
 * Punches before that hold the geocoder's whole line, which leads with
 * whatever business stands at the spot and ends with the country:
 * "Hotel X, Rue Y, Douala, Cameroon" read on the Attendance page as if the
 * hotel were where the person works. Those old lines are read here as their
 * street and city: the two parts before the country.
 */
export function placeLine(label: string | null | undefined): string {
  const parts = String(label || "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 2) return parts.join(", ");
  const [street, city] = parts.slice(-3, -1);
  // "12345 City": the postcode is not part of the town's name.
  return [street, city.replace(/^\d[\d\s-]*\s+/, "")].filter(Boolean).join(", ");
}
