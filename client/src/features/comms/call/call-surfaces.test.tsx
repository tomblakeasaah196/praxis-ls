/**
 * The call screens (calls audit PR-6; O4, F1–F6, F9, G2, G5).
 *
 * Solid surfaces that never block the app on a desktop, token colours, banners
 * in the flow, a static timer name, a recording notice that names no company,
 * the caller's own recording control, and a docked bar with its own. Each
 * screen is also run through axe, in both of the company's designs.
 */
import type * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose, optionsOf } from "@/test/choose";
import { axe } from "jest-axe";
import { IncomingRing } from "./incoming-ring";
import { CallOverlay } from "./call-overlay";
import { ActiveCallBar } from "./active-call-bar";
import type { CallScreen } from "@/lib/smartcomm-api";

const DESIGNS: CallScreen[] = ["route", "portrait"];
const ME = { name: "Paul Etoa", photo: null };

/** Nobody on a call is told which companies process it (owner, 26/12/2026). */
const VENDORS = /groq|gemini|google|anthropic|claude|deepseek/i;

/** No glass (F1): no blur, no translucent grounds. */
function expectSolid(el: HTMLElement) {
  const html = el.outerHTML;
  expect(html).not.toMatch(/backdrop-blur|backdrop-filter/);
  expect(html).not.toMatch(/bg-\[rgb\(var\(--background\)\/0\.9\d\)\]|bg-card\/\d|bg-background\/\d/);
  expect(html).not.toMatch(/brand-blue|text-white/);
}

describe("the incoming call card", () => {
  const ring = (over = {}) => {
    const h = { onAccept: vi.fn(), onDecline: vi.fn() };
    const view = render(<IncomingRing design="route" me={ME} name="Aïcha Ndongo" recordingEnabled {...h} {...over} />);
    return { ...h, view };
  };

  it("is a solid card at the top right on a desktop, never a layer over the app", () => {
    const { view } = ring();
    const card = view.container.querySelector("[data-call-surface='ring']") as HTMLElement;
    expect(card.className).toMatch(/md:right-4/);
    expect(card.className).toMatch(/md:w-\[380px\]/);
    expect(card.className).not.toMatch(/(^|\s)inset-0(\s|$)/);
    expect(card.getAttribute("aria-modal")).toBe("false");
    expectSolid(card);
  });

  it.each(DESIGNS)("%s: names the caller and says the call is recorded, with the rest behind the ⓘ (F6, G2)", async (design) => {
    const { view } = ring({ design });
    expect(screen.getByRole("alertdialog", { name: "Aïcha Ndongo" })).toBeInTheDocument();
    expect(screen.getByText("Incoming voice call")).toBeInTheDocument();
    expect(screen.getByText("This call is recorded.").closest("[role='status']")).not.toBeNull();
    expect(view.container.textContent).not.toMatch(VENDORS);
    // Off the card, and still told to a screen reader without opening it.
    const inView = () => screen.queryAllByText(/turned into a transcript and a summary/).filter((el) => !el.closest(".sr-only"));
    expect(inView()).toHaveLength(0);
    const about = screen.getByRole("button", { name: "About Recording" });
    expect(about).toHaveAccessibleDescription(/turned into a transcript and a summary/);
    await userEvent.click(about);
    expect(inView()).toHaveLength(1);
  });

  it.each(DESIGNS)("%s: moves while it rings, and the movement is hidden from a screen reader", (design) => {
    const { view } = ring({ design });
    const moving = view.container.querySelectorAll("[class*='call-ring-']");
    expect(moving.length).toBeGreaterThan(0);
    for (const el of moving) expect(el.closest("[aria-hidden]")).not.toBeNull();
  });

  it("route: the dot comes FROM the caller, who is on the right", () => {
    const { view } = ring({ design: "route" });
    expect(view.container.querySelector(".call-ring-line")!.className).toMatch(/-scale-x-100/);
  });

  it("offers Answer and Decline, and nothing about the recording: the caller decides (G0)", async () => {
    const h = ring();
    const offered = screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") || b.textContent);
    expect(offered).toEqual(["About Recording", "Full Screen", "Decline", "Answer"]);
    await userEvent.click(screen.getByRole("button", { name: "Answer" }));
    expect(h.onAccept).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(h.onDecline).toHaveBeenCalled();
  });

  it("says that a call is not recorded too, and changes the line in place when the caller changes it (G0)", () => {
    const { view } = ring({ recordingEnabled: false });
    const line = screen.getByText("This call is not recorded.").closest("[role='status']");
    expect(line).not.toBeNull();
    expect(screen.queryByRole("button", { name: "About Recording" })).not.toBeInTheDocument();
    view.rerender(<IncomingRing design="route" me={ME} name="Aïcha Ndongo" recordingEnabled onAccept={() => {}} onDecline={() => {}} />);
    expect(screen.getByText("This call is recorded.").closest("[role='status']")).toBe(line);
  });

  it("uses the destructive and ok token pairs, with no pulsing (F2, F9)", () => {
    const { view } = ring();
    expect(screen.getByRole("button", { name: "Decline" }).className).toMatch(/bg-destructive/);
    expect(screen.getByRole("button", { name: "Answer" }).className).toMatch(/bg-ok/);
    expect(view.container.innerHTML).not.toMatch(/animate-pulse/);
  });

  it("an empty name never reads 'Incoming call from '", () => {
    ring({ name: null });
    expect(screen.getByRole("heading", { name: "Someone" })).toBeInTheDocument();
  });

  it("opens to a full solid screen on a phone", async () => {
    const { view } = ring();
    await userEvent.click(screen.getByRole("button", { name: "Full Screen" }));
    const card = view.container.querySelector("[data-call-surface='ring']") as HTMLElement;
    expect(card.className).toMatch(/(^|\s)inset-0(\s|$)/);
    expect(card.getAttribute("aria-modal")).toBe("true");
  });

  it.each(DESIGNS)("%s: passes axe", async (design) => {
    const { view } = ring({ design });
    expect(await axe(view.container)).toHaveNoViolations();
  });
});

describe("the call screen", () => {
  const screenFor = (over = {}) => {
    const h = { onHangup: vi.fn(), onMute: vi.fn(), onMinimise: vi.fn(), onToggleNoise: vi.fn() };
    const view = render(
      <CallOverlay
        design="route" me={ME}
        name="Bruno" phase="in_call" elapsedS={1745} warning muted={false}
        recordingEnabled recordingLost={1}
        quality={{ state: "fair", rttMs: 200, jitterMs: 30, lossPct: 2 }}
        noise={{ enabled: true, status: "unavailable", reason: "wasm_load_failed" }}
        {...h} {...over}
      />,
    );
    return { ...h, view };
  };

  it.each(DESIGNS)("%s: is a card at the bottom right on a desktop and solid everywhere (F1, F4)", (design) => {
    const { view } = screenFor({ design });
    const s = view.container.querySelector("[data-call-surface='screen']") as HTMLElement;
    expect(s.className).toMatch(/md:bottom-4/);
    expect(s.className).toMatch(/md:w-\[380px\]/);
    expectSolid(s);
  });

  it("keeps every banner in the flow, none absolutely placed (F3)", () => {
    const { view } = screenFor();
    expect(view.container.innerHTML).not.toMatch(/absolute top-/);
    expect(screen.getByText("1 minute left")).toBeInTheDocument();
    expect(screen.getByText(/could not be uploaded/)).toBeInTheDocument();
    expect(screen.getByText("This call is recorded.")).toBeInTheDocument();
    expect(view.container.textContent).not.toMatch(VENDORS);
  });

  /* The caller's own control (G0). */
  describe("whether it is recorded", () => {
    const tick = () => screen.queryByRole("checkbox", { name: "Record This Call" });
    const button = () => screen.queryByRole("button", { name: "Record This Call" });

    it.each(DESIGNS)("%s: while it rings the caller has the tick, and presses it both ways", async (design) => {
      const onChooseRecording = vi.fn();
      const { view } = screenFor({ design, phase: "outgoing", recordingChoice: true, onChooseRecording });
      expect(tick()).toBeChecked();
      // The tick says it: no second line saying the same.
      expect(screen.queryByText("This call is recorded.")).not.toBeInTheDocument();
      await userEvent.click(tick()!);
      expect(onChooseRecording).toHaveBeenLastCalledWith(false);
      view.unmount();
      screenFor({ design, phase: "outgoing", recordingChoice: true, recordingEnabled: false, onChooseRecording });
      expect(tick()).not.toBeChecked();
      await userEvent.click(tick()!);
      expect(onChooseRecording).toHaveBeenLastCalledWith(true);
    });

    it.each(DESIGNS)("%s: in a call that is not recorded the caller can turn it on, and passes axe", async (design) => {
      const onChooseRecording = vi.fn();
      const { view } = screenFor({ design, recordingEnabled: false, recordingChoice: true, onChooseRecording });
      expect(screen.getByText("This call is not recorded.")).toBeInTheDocument();
      await userEvent.click(button()!);
      expect(onChooseRecording).toHaveBeenCalledWith(true);
      expect(await axe(view.container)).toHaveNoViolations();
    });

    it("once it records, nothing offers to stop it", () => {
      const { view } = screenFor({ recordingChoice: true, recordingStarted: true });
      expect(screen.getByText("Recording started").closest("[role='status']")).not.toBeNull();
      expect(tick()).toBeNull();
      expect(button()).toBeNull();
      expect(view.container.innerHTML).not.toMatch(/stop/i);
    });

    it("the person called reads it and is offered nothing", () => {
      screenFor({ recordingEnabled: false });
      expect(screen.getByText("This call is not recorded.")).toBeInTheDocument();
      expect(button()).toBeNull();
    });

    it("says why it did not take, beside the button", () => {
      const words = "Aïcha has an old version open, so this call cannot be recorded. After the call, ask them to press Reload.";
      screenFor({ recordingEnabled: false, recordingChoice: true, recordingProblem: words });
      expect(screen.getByText(words)).toBeInTheDocument();
      expect(button()).toBeEnabled();
    });

    it("says nothing before the server has answered the dial: nobody knows yet", () => {
      screenFor({ phase: "dialing", recordingEnabled: false });
      expect(screen.queryByText(/recorded/)).not.toBeInTheDocument();
    });
  });

  it("names its timer once, not every second (F9)", () => {
    const { view } = screenFor();
    const timer = screen.getByRole("timer");
    expect(timer).toHaveAccessibleName("Call duration");
    expect(timer).toHaveTextContent("29:05");
    view.rerender(<CallOverlay design="route" me={ME} name="Bruno" phase="in_call" elapsedS={1746} warning={false} muted={false} onHangup={() => {}} onMute={() => {}} />);
    expect(screen.getByRole("timer")).toHaveAccessibleName("Call duration");
  });

  it.each(DESIGNS)("%s: minimises, mutes, hangs up and turns the noise filter off (F5)", async (design) => {
    const h = screenFor({ design });
    await userEvent.click(screen.getByRole("button", { name: "Minimise Call" }));
    expect(h.onMinimise).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect(h.onMute).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "End Call" }));
    expect(h.onHangup).toHaveBeenCalled();
    const filter = screen.getByRole("button", { name: "Noise Filter" });
    expect(filter).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(filter);
    expect(h.onToggleNoise).toHaveBeenCalledWith(false);
    expect(screen.getByRole("button", { name: "End Call" }).className).toMatch(/bg-destructive/);
  });

  it.each(DESIGNS)("%s: passes axe, in the call and while calling", async (design) => {
    const { view } = screenFor({ design });
    expect(await axe(view.container)).toHaveNoViolations();
    view.unmount();
    const calling = screenFor({ design, phase: "outgoing", awayLine: "Last seen today at 19:59" });
    expect(await axe(calling.view.container)).toHaveNoViolations();
  });

  it.each(DESIGNS)("%s: moves only until it is answered", (design) => {
    const { view } = screenFor({ design, phase: "outgoing" });
    expect(screen.getByText("Calling…")).toBeInTheDocument();
    expect(view.container.querySelector("[class*='call-ring-']")).not.toBeNull();
    view.unmount();
    const { view: up } = screenFor({ design, phase: "in_call" });
    expect(up.container.querySelector("[class*='call-ring-']")).toBeNull();
  });

  it("when they are not online it says when they were last seen, in one line", () => {
    screenFor({ phase: "outgoing", awayLine: "Last seen today at 19:59" });
    expect(screen.getByText("Last seen today at 19:59")).toBeInTheDocument();
    expect(screen.queryByText(/looks offline/)).not.toBeInTheDocument();
  });

  it.each(DESIGNS)("%s: shows who is speaking, around their photo", (design) => {
    const { view } = screenFor({ design, voices: { me: 0, peer: 3 } });
    const faces = [...view.container.querySelectorAll("[data-voice]")].map((f) => f.getAttribute("data-voice"));
    // Route shows both people, me first; portrait shows only the other one.
    expect(faces).toEqual(design === "route" ? ["0", "3"] : ["3"]);
  });

  it("in French the buttons keep to one short word: the row has no room for more", async () => {
    const i18n = (await import("@/lib/i18n")).default;
    await i18n.changeLanguage("fr");
    try {
      const { view } = screenFor({ design: "route" });
      expect(screen.getByRole("button", { name: "Muet" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Antibruit" })).toBeInTheDocument();
      view.unmount();
      screenFor({ design: "route", muted: true });
      expect(screen.getByRole("button", { name: "Réactiver" })).toBeInTheDocument();
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("a dropped line is drawn broken, and said in words", () => {
    const { view } = screenFor({ design: "route", recovering: true });
    expect(screen.getByText("Reconnecting…")).toBeInTheDocument();
    expect(view.container.querySelector(".call-ring-dash")).not.toBeNull();
    expect(view.container.querySelector(".call-ring-dot")).toBeNull();
  });
});

/** The live region that carries the other side's microphone state. */
const peerRegion = (root: HTMLElement) => root.querySelector("[data-call-peer-muted]") as HTMLElement;

describe("the other person's microphone on the call screen", () => {
  const overlay = (over: Partial<React.ComponentProps<typeof CallOverlay>> = {}) => (
    <CallOverlay design="route" me={ME} name="Amina" phase="in_call" elapsedS={12} warning={false} muted={false}
      onHangup={() => {}} onMute={() => {}} {...over} />
  );

  it("says so by name, under the line about my own microphone", () => {
    const view = render(overlay({ peerMuted: true }));
    const line = screen.getByText("Amina's microphone is muted");
    expect(line).toBeInTheDocument();
    const mine = screen.getByText("Your microphone is on");
    expect(mine.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(peerRegion(view.container).getAttribute("data-call-peer-muted")).toBe("true");
  });

  it("is a polite live region that is there BEFORE they mute, so the change is announced", () => {
    const view = render(overlay({ peerMuted: false }));
    const region = peerRegion(view.container);
    expect(region).not.toBeNull();
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region).toBeEmptyDOMElement();
    expect(screen.queryByText(/microphone is muted/)).not.toBeInTheDocument();

    view.rerender(overlay({ peerMuted: true }));
    // The same node gained the sentence: that is what a screen reader reads out.
    expect(peerRegion(view.container)).toBe(region);
    expect(region).toHaveTextContent("Amina's microphone is muted");

    view.rerender(overlay({ peerMuted: false }));
    expect(region).toBeEmptyDOMElement();
  });

  it("both microphones can be muted at once, and each line says whose", () => {
    render(overlay({ muted: true, peerMuted: true }));
    expect(screen.getByText("Your microphone is muted")).toBeInTheDocument();
    expect(screen.getByText("Amina's microphone is muted")).toBeInTheDocument();
  });

  it("with no name to give, it still says whose microphone it is", () => {
    render(overlay({ name: null, peerMuted: true }));
    expect(screen.getByText("Their microphone is muted")).toBeInTheDocument();
  });

  it("a long name wraps the sentence, it does not cut off the word that says what happened", () => {
    const view = render(overlay({ name: "Jean-Baptiste Emmanuel Nkoulou Mbarga Atangana", peerMuted: true }));
    expect(screen.getByText("Jean-Baptiste Emmanuel Nkoulou Mbarga Atangana's microphone is muted")).toBeInTheDocument();
    expect(peerRegion(view.container).outerHTML).not.toMatch(/truncate|line-clamp|text-ellipsis/);
  });

  it("is in the flow with the other banners, in token colours, and not shown before the call is up", () => {
    const view = render(overlay({ peerMuted: true }));
    expect(view.container.innerHTML).not.toMatch(/absolute top-/);
    expect(peerRegion(view.container).className).toMatch(/text-foreground/);
    expectSolid(view.container.firstElementChild as HTMLElement);
    view.rerender(overlay({ phase: "connecting", peerMuted: true }));
    expect(screen.queryByText(/microphone is muted/)).not.toBeInTheDocument();
  });

  it("reads in French too, with no elision to get wrong", async () => {
    const i18n = (await import("@/lib/i18n")).default;
    await i18n.changeLanguage("fr");
    try {
      const view = render(overlay({ peerMuted: true }));
      expect(screen.getByText("Amina a coupé son micro")).toBeInTheDocument();
      view.rerender(overlay({ name: null, peerMuted: true }));
      expect(screen.getByText("Son micro est coupé")).toBeInTheDocument();
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("passes axe with the line showing", async () => {
    const view = render(overlay({ muted: true, peerMuted: true }));
    expect(await axe(view.container)).toHaveNoViolations();
  });
});

describe("where the call's sound plays", () => {
  const ROUTE = {
    kind: "route" as const,
    routes: [{ route: "speaker" as const, deviceId: "spk" }, { route: "earpiece" as const, deviceId: "ear" }],
    current: "speaker" as const,
    busy: false,
    failed: false,
  };
  const OUTPUT = {
    kind: "output" as const,
    outputs: [
      { deviceId: "", label: "" },
      { deviceId: "out1", label: "Speakers (Realtek)" },
      { deviceId: "out2", label: "" },
    ],
    current: "",
    busy: false,
    failed: false,
  };
  const overlay = (over: Partial<React.ComponentProps<typeof CallOverlay>> = {}) => (
    <CallOverlay design="route" me={ME} name="Amina" phase="in_call" elapsedS={12} warning={false} muted={false}
      onHangup={() => {}} onMute={() => {}} {...over} />
  );

  it("a device with nothing to choose shows no control at all (an iPhone, most desktops)", () => {
    const view = render(overlay({ audio: { kind: "none", busy: false, failed: false } }));
    expect(view.container.querySelector("[data-call-sound]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sound" })).not.toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    view.rerender(overlay({}));
    expect(view.container.querySelector("[data-call-sound]")).toBeNull();
  });

  const openSound = () => userEvent.click(screen.getByRole("button", { name: "Sound" }));

  it("the choice is behind one Sound button, which says whether it is open", async () => {
    render(overlay({ audio: ROUTE }));
    const button = screen.getByRole("button", { name: "Sound" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    await openSound();
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(button.getAttribute("aria-controls")!)).toContainElement(screen.getByRole("radiogroup"));
    await openSound();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });

  it("the phone's switch names both routes, marks the one in use, and asks for the other", async () => {
    const onAudioRoute = vi.fn();
    render(overlay({ audio: ROUTE, onAudioRoute }));
    await openSound();
    const group = screen.getByRole("radiogroup", { name: "Call Sound" });
    expect(group).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Speaker" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Earpiece" })).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByRole("radio", { name: "Headset" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Earpiece" }));
    expect(onAudioRoute).toHaveBeenCalledWith("earpiece");
  });

  it("a connected headset is a third choice", async () => {
    render(overlay({
      audio: { ...ROUTE, routes: [...ROUTE.routes, { route: "headset", deviceId: "bt" }], current: "headset" },
    }));
    await openSound();
    expect(screen.getByRole("radio", { name: "Headset" })).toHaveAttribute("aria-checked", "true");
  });

  it("while a change is in flight the switch cannot be tapped again", async () => {
    const onAudioRoute = vi.fn();
    render(overlay({ audio: { ...ROUTE, busy: true }, onAudioRoute }));
    await openSound();
    expect(screen.getByRole("radio", { name: "Earpiece" })).toBeDisabled();
    await userEvent.click(screen.getByRole("radio", { name: "Earpiece" }));
    expect(onAudioRoute).not.toHaveBeenCalled();
  });

  it("the desktop's chooser lists the system default and each device, and asks for the one picked", async () => {
    const onAudioOutput = vi.fn();
    render(overlay({ audio: OUTPUT, onAudioOutput }));
    await openSound();
    const select = screen.getByRole("combobox", { name: "Sound Output" });
    expect(select).toHaveAttribute("value", "");
    expect(optionsOf(select)).toEqual([
      "System Default", "Speakers (Realtek)", "Output 2",
    ]);
    choose(select, "out1");
    expect(onAudioOutput).toHaveBeenCalledWith("out1");
  });

  it("a change that did not take says so calmly, in the flow, and never as an error dialog", () => {
    const view = render(overlay({ audio: { ...ROUTE, failed: true } }));
    const line = screen.getByText("The sound could not be switched. It is still playing where it was.");
    expect(line.closest("[role='status']")).not.toBeNull();
    expect(line.closest("[role='status']")!.className).toMatch(/text-warn/);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    // The switch is still there and still on the route that is really in use.
    expect(screen.getByRole("radio", { name: "Speaker" })).toHaveAttribute("aria-checked", "true");
    expect(view.container.innerHTML).not.toMatch(/absolute top-/);
  });

  it("is only offered once the call is up", () => {
    render(overlay({ phase: "connecting", audio: ROUTE }));
    expect(screen.queryByRole("button", { name: "Sound" })).not.toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });

  it("reads in French", async () => {
    const i18n = (await import("@/lib/i18n")).default;
    await i18n.changeLanguage("fr");
    try {
      const view = render(overlay({ audio: { ...ROUTE, failed: true } }));
      expect(screen.getByRole("radiogroup", { name: "Son de l'appel" })).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: "Haut-parleur" })).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: "Écouteur" })).toBeInTheDocument();
      expect(screen.getByText("La sortie audio n'a pas pu être changée. Le son sort toujours au même endroit.")).toBeInTheDocument();
      view.rerender(overlay({ audio: OUTPUT }));
      await userEvent.click(screen.getByRole("button", { name: "Son" }));
      expect(optionsOf(screen.getByRole("combobox", { name: "Sortie audio" }))).toEqual([
        "Sortie par défaut du système", "Speakers (Realtek)", "Sortie 2",
      ]);
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("passes axe as a switch and as a chooser", async () => {
    const view = render(overlay({ audio: { ...ROUTE, failed: true } }));
    expect(await axe(view.container)).toHaveNoViolations();
    view.rerender(overlay({ audio: OUTPUT }));
    await openSound();
    expect(screen.getByRole("combobox", { name: "Sound Output" })).toBeInTheDocument();
    expect(await axe(view.container)).toHaveNoViolations();
  });
});

describe("the other person's microphone on the docked bar", () => {
  const bar = (over: Partial<React.ComponentProps<typeof ActiveCallBar>> = {}) => (
    <ActiveCallBar design="route" name="Amina" phase="in_call" elapsedS={65} muted={false}
      onMute={() => {}} onHangup={() => {}} onExpand={() => {}} {...over} />
  );

  it("says their microphone is muted, under the name, outside the button that would swallow it", () => {
    const view = render(bar({ peerMuted: true }));
    const line = screen.getByText("Their microphone is muted");
    expect(line).toBeInTheDocument();
    expect(line.closest("button")).toBeNull();
    expect(peerRegion(view.container).getAttribute("aria-live")).toBe("polite");
  });

  it("gets a row of its own and is never cut short: the last word is the one that matters", () => {
    const view = render(bar({ peerMuted: true, onOpenConversation: () => {} }));
    const region = peerRegion(view.container);
    // A direct child of the bar, after the row of controls, not squeezed in beside them.
    const surface = view.container.querySelector("[data-call-surface='bar']") as HTMLElement;
    expect(region.parentElement).toBe(surface);
    expect(surface.lastElementChild).toBe(region);
    expect(region.querySelector("button")).toBeNull();
    expect(region.outerHTML).not.toMatch(/truncate|line-clamp|text-ellipsis/);
  });

  it("the live region is there before they mute, empty, and says nothing while the call is still connecting", () => {
    const view = render(bar({ peerMuted: false }));
    const region = peerRegion(view.container);
    expect(region).toBeEmptyDOMElement();
    view.rerender(bar({ peerMuted: true }));
    expect(peerRegion(view.container)).toBe(region);
    expect(region).toHaveTextContent("Their microphone is muted");
    view.rerender(bar({ phase: "connecting", peerMuted: true }));
    expect(region).toBeEmptyDOMElement();
  });

  it("stays solid and passes axe with the line showing", async () => {
    const view = render(bar({ peerMuted: true, muted: true }));
    expectSolid(view.container.firstElementChild as HTMLElement);
    expect(await axe(view.container)).toHaveNoViolations();
  });
});

describe("the docked in-call bar (F4)", () => {
  it("has the clock, mute, open conversation, expand and hang up", async () => {
    const h = { onMute: vi.fn(), onHangup: vi.fn(), onExpand: vi.fn(), onOpenConversation: vi.fn() };
    const view = render(<ActiveCallBar design="portrait" name="Bruno" phase="in_call" elapsedS={65} muted recordingEnabled {...h} />);
    expect(screen.getByText("1:05")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Unmute" }));
    await userEvent.click(screen.getByRole("button", { name: "Conversation" }));
    await userEvent.click(screen.getAllByRole("button", { name: "Open the Call" })[0]);
    await userEvent.click(screen.getByRole("button", { name: "End Call" }));
    expect(h.onMute).toHaveBeenCalled();
    expect(h.onOpenConversation).toHaveBeenCalled();
    expect(h.onExpand).toHaveBeenCalled();
    expect(h.onHangup).toHaveBeenCalled();
    expectSolid(view.container.firstElementChild as HTMLElement);
    expect(await axe(view.container)).toHaveNoViolations();
  });
});
