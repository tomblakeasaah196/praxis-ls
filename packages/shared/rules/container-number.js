"use strict";
/**
 * A container number, as it is painted on the box (ISO 6346): four letters, six
 * digits and a check digit, MSKU1234565.
 *
 * Shared because three places read one: the file's containers window warns while
 * the number is being typed, the API refuses what is plainly not one, and the
 * mailbox looks for them in a message.
 *
 * THE CHECK DIGIT IS A WARNING, NEVER A REFUSAL. It catches nearly every slip
 * of the finger, and a wrong number on a file is found at the port gate. But
 * shipper-owned boxes do exist whose painted digit is wrong, and the paper has
 * to say what the box says.
 */

/** Capitals, with the spaces and dashes people type taken out. */
const clean = (value) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Is it shaped like one? The last digit may be missing: old papers leave it off. */
const isContainerNumber = (value) => /^[A-Z]{4}\d{6,7}$/.test(clean(value));

/**
 * Does the check digit fit? Letters map A=10 upwards, skipping the multiples of
 * 11; each weighs 2^position; the sum mod 11 is the digit, with 10 written as 0.
 * False for anything that is not a whole number with its digit.
 */
function checkDigitFits(value) {
  const s = clean(value);
  if (!/^[A-Z]{4}\d{7}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const ch = s[i];
    let n;
    if (ch >= "0" && ch <= "9") n = ch.charCodeAt(0) - 48;
    else {
      n = ch.charCodeAt(0) - 65 + 10;
      if (n >= 11) n += 1;
      if (n >= 22) n += 1;
      if (n >= 33) n += 1;
    }
    sum += n * 2 ** i;
  }
  return ((sum % 11) % 10) === Number(s[10]);
}

module.exports = { clean, isContainerNumber, checkDigitFits };
