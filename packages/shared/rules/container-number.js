"use strict";
/**
 * A container number, as it is painted on the box (ISO 6346): four letters, six
 * digits and a check digit, MSKU1234565.
 *
 * Shared because three places read one: the file's containers window warns while
 * the number is being typed, the API refuses what is plainly not one, and the
 * mailbox looks for them in a message.
 *
 * ALL SEVEN DIGITS (owner, 31/12/2026). Six were let through, because old papers
 * leave the check digit off; the port does not. It is asked of a number somebody
 * writes now. One the file, or the paper, already holds is never asked about
 * again: whoever saves the list for another reason is not stopped by it.
 *
 * THE CHECK DIGIT IS A WARNING, NEVER A REFUSAL. It catches nearly every slip
 * of the finger, and a wrong number on a file is found at the port gate. But
 * shipper-owned boxes do exist whose painted digit is wrong, and the paper has
 * to say what the box says.
 */

/** Capitals, with the spaces and dashes people type taken out. */
const clean = (value) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** What is said of one that is not. */
const NOT_A_NUMBER = "A container number is four letters and seven digits, like MSKU1234565.";

/** Is it shaped like one? */
const isContainerNumber = (value) => /^[A-Z]{4}\d{7}$/.test(clean(value));

/**
 * May it be written: a whole number, or one of those already held.
 * @param held the numbers the file, or the paper, holds today
 */
const mayBeWritten = (value, held = []) => isContainerNumber(value) || held.some((h) => Boolean(clean(h)) && clean(h) === clean(value));

/** A whole number whose last digit disagrees with the rest: "Check this number", never a refusal. */
const isDoubtful = (value) => isContainerNumber(value) && !checkDigitFits(value);

/**
 * Does the check digit fit? Letters map A=10 upwards, skipping the multiples of
 * 11; each weighs 2^position; the sum mod 11 is the digit, with 10 written as 0.
 * False for anything that is not a whole number with its digit.
 */
function checkDigitFits(value) {
  const s = clean(value);
  if (!isContainerNumber(s)) return false;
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

module.exports = { NOT_A_NUMBER, clean, isContainerNumber, mayBeWritten, isDoubtful, checkDigitFits };
