/**
 * The password rule, as the API enforces it (src/shared/security/password-policy.js):
 * at least 8 characters with a lowercase letter, an uppercase letter, a number
 * and a symbol. The forms used to check the length alone, so a password the
 * server refuses could be typed and sent, and the refusal arrived as a toast
 * after the fact. Held equal to the policy by tests/unit/platform-password-rule.test.js.
 */
export const PASSWORD_MIN = 8;

/** What a password still needs, in words, or [] when it is acceptable. */
export function passwordNeeds(pw: string): string[] {
  const needs: string[] = [];
  if (pw.length < PASSWORD_MIN) needs.push(`at least ${PASSWORD_MIN} characters`);
  if (!/[a-z]/.test(pw)) needs.push("a lowercase letter");
  if (!/[A-Z]/.test(pw)) needs.push("an uppercase letter");
  if (!/[0-9]/.test(pw)) needs.push("a number");
  if (!/[^A-Za-z0-9]/.test(pw)) needs.push("a symbol");
  return needs;
}
