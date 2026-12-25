/**
 * What the server says about a step of the call test, in the reader's
 * language: the cause, the fix, and each check's label and error. A cause can
 * be several faults kept apart by "; ", each of them "which check: what went
 * wrong". What a provider itself answered stays as it answered it.
 */
import { screenLang, tr, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";

const CHECKS: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^(EN|FR) clip via (\w+)$/, (m) => tv(m[1] === "FR" ? "French clip through {{provider}}" : "English clip through {{provider}}", { provider: m[2] })],
  [/^Summary via (\w+)$/, (m) => tv("Summary through {{provider}}", { provider: m[1] })],
  [/^Your part (\d+)(?: \((.+)\))?$/, (m) => {
    const part = tv("Your recording, part {{n}}", { n: m[1] });
    return m[2] ? `${part} (${m[2] === "no provider" ? tr("no provider") : m[2]})` : part;
  }],
];

export function checkLabel(label: string): string {
  for (const [shape, say] of CHECKS) {
    const m = shape.exec(label);
    if (m) return say(m);
  }
  return serverWords(label);
}

function oneFault(text: string): string {
  const whole = serverWords(text);
  if (whole !== text) return whole;
  const at = text.indexOf(": ");
  const label = at > 0 ? checkLabel(text.slice(0, at)) : "";
  if (!label || label === text.slice(0, at)) return text;
  return tv("{{label}}: {{value}}", { label, value: serverWords(text.slice(at + 2)) });
}

export function diagWords(text?: string | null): string {
  if (!text) return "";
  const whole = serverWords(text);
  return whole !== text ? whole : text.split("; ").map(oneFault).join(screenLang() === "fr" ? "\u202f; " : "; ");
}
