/**
 * An uploaded picture of a signature, turned into the mark the signing API
 * stores (SET-02, Configure review, 10/12/2026).
 *
 * public-web's copy of `client/src/features/public/mark-picture.ts`; the two are
 * kept in step by hand, since this app cannot import from the staff app.
 *
 * The public signing page offers three ways to sign: draw, upload a picture,
 * or print and sign. An uploaded picture is the DRAWN card's mark by another
 * route: the evidence is the same emailed code, and the picture is only what
 * prints on the seal. So it must meet the drawn mark's contract exactly: a PNG
 * or JPEG data URL no longer than the API's cap (signature_public.validator,
 * 200 KB, because the mark is stored on the signature row and read with it).
 *
 * The upload engine has already compressed the file (profile `brand`, so it is
 * never tonally corrected: a signature must print as the person made it). This
 * is the last step: keep it as it is when it fits, otherwise scale it down, and
 * fall back to JPEG for a photo saved as PNG, which no edge cap brings under
 * the limit on its own.
 */

/** The API's cap on `mark_image_b64`, in characters of the data URL. */
export const MARK_MAX_CHARS = 200_000;

const DATA_URL = /^data:image\/(png|jpeg);base64,/;

/** The longest edges tried, largest first. A printed seal is a few centimetres. */
const EDGES = [900, 640, 420];

function readDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("PICTURE_UNREADABLE"));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("PICTURE_UNREADABLE"));
    img.src = src;
  });
}

function encode(img: HTMLImageElement, edge: number, type: "image/png" | "image/jpeg"): string {
  const longest = Math.max(img.naturalWidth, img.naturalHeight) || 1;
  const scale = Math.min(1, edge / longest);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("NO_CANVAS");
  if (type === "image/jpeg") {
    // Paper, not a theme token: JPEG has no transparency, and the mark is
    // printed onto a white document whatever the viewer's theme is.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL(type, 0.85);
}

/** The data URL to send as `mark_image_b64`. Reports progress as it goes. */
export async function markFromPicture(
  file: File,
  onProgress: (percent: number) => void = () => {},
): Promise<string> {
  const original = await readDataUrl(file);
  onProgress(40);
  if (original.length <= MARK_MAX_CHARS && DATA_URL.test(original)) return original;

  const img = await loadImage(original);
  onProgress(60);
  const types: ("image/png" | "image/jpeg")[] =
    file.type === "image/png" ? ["image/png", "image/jpeg"] : ["image/jpeg"];
  for (const type of types) {
    for (const edge of EDGES) {
      const out = encode(img, edge, type);
      if (out.length <= MARK_MAX_CHARS && DATA_URL.test(out)) return out;
    }
  }
  throw new Error("PICTURE_TOO_DETAILED");
}
