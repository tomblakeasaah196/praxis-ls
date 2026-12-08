import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { DeliveryTicks } from "./message-bubble";

/*
 * WhatsApp's ticks (owner decision, 8 Dec 2026): a clock while sending, one
 * grey tick when stored, two grey when delivered, two in the accent colour when
 * read. Drawn, so each has a name a screen reader says.
 */
describe("DeliveryTicks", () => {
  const tick = (state: Parameters<typeof DeliveryTicks>[0]["state"]) =>
    render(<DeliveryTicks state={state} />).container.querySelector("svg");

  it("names every state", () => {
    expect(tick("SENDING")?.getAttribute("aria-label")).toBe("Sending");
    expect(tick("SENT")?.getAttribute("aria-label")).toBe("Sent");
    expect(tick("DELIVERED")?.getAttribute("aria-label")).toBe("Delivered");
    expect(tick("READ")?.getAttribute("aria-label")).toBe("Read");
    expect(tick("FAILED")?.getAttribute("aria-label")).toBe("Not sent");
  });

  it("one tick for sent, two for delivered and read, and only read takes the accent", () => {
    expect(tick("SENT")?.querySelectorAll("path")).toHaveLength(1);
    expect(tick("DELIVERED")?.querySelectorAll("path")).toHaveLength(2);
    expect(tick("DELIVERED")?.getAttribute("class")).not.toMatch(/text-primary-ink/);
    expect(tick("READ")?.querySelectorAll("path")).toHaveLength(2);
    expect(tick("READ")?.getAttribute("class")).toMatch(/text-primary-ink/);
  });

  it("draws nothing for a message with no state (somebody else's)", () => {
    expect(render(<DeliveryTicks state={null} />).container.firstChild).toBeNull();
  });
});
