/** The question that spares the first call its freeze: once, only for somebody
 *  who has calls, and never in the way of anything. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchCallCapabilities } from "@/lib/smartcomm-api";
import { refreshCallCapabilities, resetCallCapabilities } from "./call-capabilities";
import { resetCallWarmUp, warmUpCalls } from "./call-warmup";

vi.mock("@/lib/smartcomm-api", async (load) => ({ ...(await load<object>()), fetchCallCapabilities: vi.fn() }));

const encodingInfo = vi.fn();
const settled = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  resetCallWarmUp();
  resetCallCapabilities();
  encodingInfo.mockReset().mockResolvedValue({ supported: true });
  vi.stubGlobal("navigator", { ...navigator, mediaCapabilities: { encodingInfo } });
});
afterEach(() => vi.unstubAllGlobals());

const has = (calls: boolean) =>
  vi.mocked(fetchCallCapabilities).mockResolvedValue({ calls, can_dial: calls, recording: false, settings_admin: false });

describe("asking the graphics card before the first call", () => {
  it("asks about a WebRTC video, the one question that spares the freeze", async () => {
    await expect(warmUpCalls()).resolves.toBe("asked");
    expect(encodingInfo).toHaveBeenCalledWith(expect.objectContaining({ type: "webrtc", video: expect.objectContaining({ contentType: "video/H264" }) }));
  });

  it("is once per page, however often the app asks what calls it has", async () => {
    has(true);
    refreshCallCapabilities();
    await settled();
    refreshCallCapabilities();
    await settled();
    expect(encodingInfo).toHaveBeenCalledTimes(1);
  });

  it("is not for somebody without calls", async () => {
    has(false);
    refreshCallCapabilities();
    await settled();
    expect(encodingInfo).not.toHaveBeenCalled();
  });

  it("lets a browser that refuses, or has no such question, go on as before", async () => {
    encodingInfo.mockRejectedValue(new TypeError("webrtc is not a valid type"));
    await expect(warmUpCalls()).resolves.toBe("not_possible");
    resetCallWarmUp();
    vi.stubGlobal("navigator", { ...navigator, mediaCapabilities: undefined });
    await expect(warmUpCalls()).resolves.toBe("not_possible");
  });
});
