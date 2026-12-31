/**
 * The room of a screen that is shared in a call of two (guide, chapter G5): a picture and
 * nothing else. The two voices stay on their own connection (call-engine.ts), so
 * the call does not notice this room, whether it opens, breaks or closes.
 *
 * It is a room-engine.ts whose pass opens no microphone. One at a time: a picture
 * that begins has a new one, and what an older one still says is not heard.
 */
import type { ScreenEntry } from "@/lib/group-call-api";
import { RoomEngine, type RoomEvents, type RoomPass } from "./room-engine";
import type { PictureEvents } from "./room-picture";

type Deps = {
  me: () => string | null;
  /** A way in. Null: nobody shares any more, or it is not mine to see. */
  pass: () => Promise<ScreenEntry | null>;
  heardBeside: NonNullable<RoomEvents["heardBeside"]>;
  picture: PictureEvents;
  /** Thirty seconds without a way in: the room is left. */
  onCut: () => void;
};

/** The room was closed behind another picture, and there is a new one in a moment. */
const CLOSED_MS = 700;

export class ScreenRoom {
  private engine: RoomEngine | null = null;
  private settle: ((isIn: boolean) => void) | null = null;
  private others = new Set<string>();
  /** The answer to Share brings a pass with it. */
  given: RoomPass | null = null;

  constructor(private readonly d: Deps) {}

  /** What group-show.ts asks of a room. */
  readonly picture = {
    show: async (track: MediaStreamTrack): Promise<void> => {
      const engine = this.enter();
      if (await new Promise<boolean>((done) => { this.settle = done; })) await engine?.picture.show(track);
    },
    hide: () => this.leave(),
    look: () => this.engine?.picture.look(),
    showAnyway: () => this.engine?.picture.showAnyway(),
  };

  get open(): boolean {
    return this.engine !== null;
  }
  /** Somebody else is in it, and says so. */
  sees(id: string): boolean {
    return this.others.has(id);
  }

  enter(): RoomEngine | null {
    this.leave();
    const me = this.d.me();
    if (!me) return null;
    const mine = () => this.engine === engine;
    const engine: RoomEngine = new RoomEngine(me, {
      pass: async () => {
        const pass = mine() ? await this.d.pass() : null;
        if (!pass && mine()) this.leave();
        return pass;
      },
      onIn: () => mine() && this.settled(true),
      onPeople: (facts) => {
        if (mine()) this.others = new Set(Object.keys(facts).filter((id) => !facts[id].lost));
      },
      onOut: (why) => {
        if (!mine()) return;
        // Another page of mine has it now.
        if (why === "elsewhere") return this.leave();
        this.others.clear();
        setTimeout(() => mine() && engine.comeBack(), CLOSED_MS);
      },
      onCut: () => {
        if (!mine()) return;
        this.leave();
        this.d.onCut();
      },
      picture: this.d.picture,
      heardBeside: this.d.heardBeside,
      onRecovering: nothing, onAudioBlocked: nothing, onQuality: nothing, onNoise: nothing, onStream: nothing, onMutedByHost: nothing, onHeldBack: nothing,
    });
    this.engine = engine;
    const { given } = this;
    this.given = null;
    if (given) engine.enter(given);
    else engine.comeBack();
    return engine;
  }

  leave(): void {
    const { engine } = this;
    this.engine = null;
    this.others.clear();
    this.settled(false);
    engine?.leave();
  }

  private settled(isIn: boolean): void {
    const { settle } = this;
    this.settle = null;
    settle?.(isIn);
  }
}

/** A room without voices has nothing to say of them. */
const nothing = () => {};
