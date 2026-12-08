"use strict";
/**
 * The message an employee reads when they press "I Disagree" with no reason
 * (My Workspace audit, items 3 and 53). It reached the screen with an em dash
 * in it; nothing a tenant reads carries one.
 */
const { reviewRespond } = require("../../src/modules/hr/appraisal/appraisal.validator");

function run(body) {
  let err = null;
  reviewRespond({ body }, {}, (e) => {
    err = e || null;
  });
  return err;
}

describe("appraisal reviewRespond validator", () => {
  it("refuses a dispute with no comment, in a sentence with no dash", () => {
    const err = run({ agree: false, comment: "  " });
    expect(err).not.toBeNull();
    const [message] = err.details.comment;
    expect(message).toBe("Say why you disagree. This is the part that gets read later.");
    expect(message).not.toMatch(/[–—]/);
  });

  it("accepts an acknowledgement with no comment", () => {
    expect(run({ agree: true })).toBeNull();
  });
});
