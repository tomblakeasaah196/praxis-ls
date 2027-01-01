/** What only some signers need, a file of its own: the signature area, and the copy
 *  signed by hand. They are made of the same parts (sign-page.tsx says when each
 *  is fetched). */
export const loadLater = () => import("./later");
export const loadPad = () => loadLater().then((m) => m.DrawnMark);
