/** The signature area's code, a file of its own (sign-page.tsx says when it is fetched). */
export const loadPad = () => import("./drawn-mark").then((m) => m.DrawnMark);
