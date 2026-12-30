/**
 * Where the call's sound plays (audio-route.ts), for whichever engine carries
 * it: the call of two (call-engine.ts) or the group (room-engine.ts).
 *
 * On a phone the route follows the microphone in use, so Speaker and Earpiece
 * move the call onto another microphone; on a computer the output device is
 * chosen. Any failure leaves the call and its sound exactly where they were.
 */
import { audioControl, canSetSinkId, listAudioDevices, type AudioState, type PhoneRoute } from "./audio-route";
import { primeNoiseContext, type NoiseFilterStatus } from "./call-engine";

export type SoundEngine = {
  readonly stream: MediaStream | null;
  readonly micDeviceId: string | null;
  readonly outputDeviceId: string;
  readonly noiseWanted: boolean;
  readonly noiseFilter: { status: NoiseFilterStatus };
  switchMicrophone: (deviceId: string, opts?: { noiseContext?: AudioContext | null }) => Promise<boolean>;
  setOutputDevice: (deviceId: string) => Promise<boolean>;
};

type Deps = {
  /** The engine whose sound it is, while the call has sound. */
  engine: () => SoundEngine | null;
  get: () => AudioState;
  set: (audio: AudioState) => void;
  /** The call is on another microphone now: the recorder follows it. */
  moved?: (stream: MediaStream) => void;
};

export class SoundControl {
  constructor(private readonly d: Deps) {}

  /**
   * Read the device list and work out which sound control, if any, this device
   * can offer. Runs when media connects and whenever the list changes (a
   * headset plugged in or taken out). Never throws: no list is no control.
   */
  async refresh(): Promise<void> {
    const e = this.d.engine();
    if (!e) return;
    const devices = await listAudioDevices();
    if (this.d.engine() !== e) return;
    // The chosen output device was unplugged: back to the system default,
    // rather than a call that plays into a device that is gone. Only on a list
    // that came back with something in it: an empty one is a browser that would
    // not answer, and that is no reason to move the sound.
    const sink = e.outputDeviceId;
    if (sink && devices.length > 0 && !devices.some((d) => d.kind === "audiooutput" && d.deviceId === sink)) {
      await e.setOutputDevice("");
      if (this.d.engine() !== e) return;
    }
    const control = audioControl(devices, {
      canSetSink: canSetSinkId(),
      micDeviceId: e.micDeviceId,
      sinkId: e.outputDeviceId,
    });
    const { busy, failed } = this.d.get();
    this.d.set({ ...control, busy, failed });
  }

  /** Speaker, earpiece or headset on a phone (Android Chrome). Called from the tap. */
  async route(route: PhoneRoute): Promise<void> {
    const e = this.d.engine();
    const audio = this.d.get();
    if (!e || audio.kind !== "route" || audio.busy) return;
    const target = audio.routes.find((r) => r.route === route);
    if (!target || audio.current === route) return;
    // Inside the tap: a running context for the filter's rebuilt graph (E5).
    const noiseContext = e.noiseWanted && e.noiseFilter.status !== "unavailable" ? primeNoiseContext() : null;
    this.d.set({ ...audio, busy: true, failed: false });
    const ok = await e.switchMicrophone(target.deviceId, { noiseContext });
    if (this.d.engine() !== e) return;
    if (ok && e.stream) this.d.moved?.(e.stream);
    // The device list may have changed under the swap (a headset plugged in):
    // `busy` is cleared whatever the control has become.
    const now = this.d.get();
    this.d.set(now.kind === "route"
      ? { ...now, busy: false, failed: !ok, current: ok ? route : now.current }
      : { ...now, busy: false, failed: false });
  }

  /** The output device on a desktop (setSinkId). Called from the chooser. */
  async output(deviceId: string): Promise<void> {
    const e = this.d.engine();
    const audio = this.d.get();
    if (!e || audio.kind !== "output" || audio.busy || audio.current === deviceId) return;
    if (!audio.outputs.some((o) => o.deviceId === deviceId)) return;
    this.d.set({ ...audio, busy: true, failed: false });
    const ok = await e.setOutputDevice(deviceId);
    if (this.d.engine() !== e) return;
    const now = this.d.get();
    this.d.set(now.kind === "output"
      ? { ...now, busy: false, failed: !ok, current: ok ? deviceId : now.current }
      : { ...now, busy: false, failed: false });
  }
}
