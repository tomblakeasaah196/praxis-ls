/**
 * The real size of a picture, in pixels, once the browser has it; null before
 * that, when there is none, and when it does not load.
 *
 * For telling somebody that the picture they chose is too small for what it is
 * for ("it is 500 by 500 pixels") instead of speaking in generalities. Runs on
 * a pasted address as well as on an upload.
 */
import * as React from "react";

export type ImageSize = { width: number; height: number };

export function useImageSize(src: string | null | undefined): ImageSize | null {
  const [size, setSize] = React.useState<ImageSize | null>(null);
  React.useEffect(() => {
    setSize(null);
    if (!src) return undefined;
    let live = true;
    const img = new Image();
    img.onload = () => live && setSize({ width: img.naturalWidth, height: img.naturalHeight });
    img.src = src;
    return () => {
      live = false;
    };
  }, [src]);
  return size;
}

/** A drawing has no pixels to run out of: its size is only its page. */
const isDrawing = (src: string) => /\.svg(\?|#|$)|^data:image\/svg/i.test(src);

/** The size of a picture that is smaller than `side` on either edge, else null. */
export function useTooSmall(src: string | null | undefined, side: number): ImageSize | null {
  const size = useImageSize(src && !isDrawing(src) ? src : null);
  return size && Math.min(size.width, size.height) < side ? size : null;
}
