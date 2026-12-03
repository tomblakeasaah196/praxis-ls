/**
 * The drawing surface for My Signature: a pen on a canvas, exported as a PNG
 * with a transparent background so it prints on any paper colour.
 *
 * Deliberately small. It is not the counterparty's pad (public-web carries its
 * own, and the two apps cannot share code); it draws once, at home, for a mark
 * that is then applied with a proof. Pointer events cover mouse, pen and touch
 * alike, and `touch-action: none` stops a finger from scrolling the page while
 * it signs.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";

export type SignaturePadHandle = {
  /** The drawing as a PNG file, or null when nothing has been drawn. */
  toFile: () => Promise<File | null>;
  clear: () => void;
};

const WIDTH = 600;
const HEIGHT = 200;

export const SignaturePad = React.forwardRef<SignaturePadHandle, { onChange?: (empty: boolean) => void }>(
  function SignaturePad({ onChange }, ref) {
    const canvas = React.useRef<HTMLCanvasElement>(null);
    const drawing = React.useRef(false);
    const last = React.useRef<{ x: number; y: number } | null>(null);
    const [empty, setEmpty] = React.useState(true);

    const ctx = () => {
      const c = canvas.current?.getContext("2d");
      if (!c) return null;
      c.lineWidth = 2.6;
      c.lineCap = "round";
      c.lineJoin = "round";
      // Ink is the pen's colour, not a theme token: it is the signature itself,
      // and it must print dark on paper whatever the screen's theme is.
      c.strokeStyle = "#111827";
      return c;
    };

    const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * WIDTH, y: ((e.clientY - r.top) / r.height) * HEIGHT };
    };

    const mark = (next: boolean) => {
      setEmpty(next);
      onChange?.(next);
    };

    const clear = React.useCallback(() => {
      const c = canvas.current?.getContext("2d");
      c?.clearRect(0, 0, WIDTH, HEIGHT);
      mark(true);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    React.useImperativeHandle(ref, () => ({
      clear,
      toFile: () =>
        new Promise<File | null>((resolve) => {
          if (empty || !canvas.current) return resolve(null);
          canvas.current.toBlob((blob) => {
            resolve(blob ? new File([blob], "signature.png", { type: "image/png" }) : null);
          }, "image/png");
        }),
    }), [clear, empty]);

    return (
      <div className="flex flex-col gap-2">
        <canvas
          ref={canvas}
          width={WIDTH}
          height={HEIGHT}
          role="img"
          aria-label={tr("Signature drawing area")}
          className="h-40 w-full max-w-xl cursor-crosshair rounded-md border border-dashed bg-background"
          style={{ touchAction: "none" }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drawing.current = true;
            last.current = point(e);
          }}
          onPointerMove={(e) => {
            if (!drawing.current || !last.current) return;
            const c = ctx();
            if (!c) return;
            const p = point(e);
            c.beginPath();
            c.moveTo(last.current.x, last.current.y);
            c.lineTo(p.x, p.y);
            c.stroke();
            last.current = p;
            if (empty) mark(false);
          }}
          onPointerUp={() => {
            drawing.current = false;
            last.current = null;
          }}
          onPointerLeave={() => {
            drawing.current = false;
            last.current = null;
          }}
        />
        <div>
          <Button type="button" variant="ghost" size="sm" icon={null} onClick={clear} disabled={empty}>
            {tr("Clear")}
          </Button>
        </div>
      </div>
    );
  },
);
