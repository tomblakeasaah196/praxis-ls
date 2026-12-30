/**
 * The first call of the day starts without a freeze.
 *
 * The first `RTCPeerConnection` of a freshly started Chrome waits while the
 * browser asks the graphics card which video it can encode, sound only or not.
 * Measured on 30/12/2026 on a laptop with two graphics cards: 3 to 5 seconds,
 * and the whole page stands still for them, right after Call or Answer is
 * pressed. The next one takes 5 ms.
 *
 * `mediaCapabilities` asks the graphics card the same thing without holding the
 * page: after it, the first connection took 4 ms. So the app asks as soon as it
 * knows this person has calls. No microphone, no camera, nothing sent anywhere,
 * and the answer itself is not used.
 */
export type WarmUp = "asked" | "not_possible";

let asked: Promise<WarmUp> | null = null;

/** Once per page. A browser that has no such question simply starts as before. */
export function warmUpCalls(media: Pick<MediaCapabilities, "encodingInfo"> | undefined = navigator.mediaCapabilities): Promise<WarmUp> {
  asked ??= ask(media);
  return asked;
}

async function ask(media: Pick<MediaCapabilities, "encodingInfo"> | undefined): Promise<WarmUp> {
  if (!media?.encodingInfo) return "not_possible";
  return media
    .encodingInfo({
      type: "webrtc",
      video: { contentType: "video/H264", width: 640, height: 480, bitrate: 500_000, framerate: 15 },
    })
    .then(() => "asked" as const, () => "not_possible" as const);
}

/** Tests only: a new page. */
export function resetCallWarmUp(): void {
  asked = null;
}
