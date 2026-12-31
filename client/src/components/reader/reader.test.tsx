/** The full-screen reader (reader.tsx): the page it opens at, what it offers, and what it says. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const real = await apiClientMock();
  return { ...real, tenant: (path: string, o?: { method?: string; body?: unknown }) => {
    if (o?.method) wrote.push([path, o.body]);
    return real.tenant(path);
  } };
});
const { wrote } = vi.hoisted(() => ({ wrote: [] as [string, unknown][] }));
const { openPdf, outline } = vi.hoisted(() => ({ openPdf: vi.fn(), outline: vi.fn() }));
vi.mock("@/lib/pdf-source", () => ({ openPdf }));
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());
import { resetNotes, textBeingRead, turnTo } from "@/features/notes/notes-store";
import { Reader, type ReaderProps } from "./reader";
import type { Highlight } from "@/lib/reading-api";
import { highlightAt } from "./highlights";
import { asSaid, linesOf, quoted, selectedIn } from "./words";

const WORDS = ["Customs duty is due.", "Nothing here.", "The duty, and the DUTY again."];
const pdfOf = (words: string[], painted = false) => ({
  numPages: words.length,
  getOutline: outline,
  getPageIndex: async (r: { num: number }) => r.num,
  getPage: async (n: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 595 * scale, height: 842 * scale }),
    getTextContent: async () => ({ items: words[n - 1] ? [{ str: words[n - 1], hasEOL: true }] : [] }),
    render: () => ({ promise: painted ? Promise.resolve() : new Promise(() => {}), cancel: vi.fn() }),
  }),
});

const props = (over: Partial<ReaderProps> = {}): ReaderProps => ({
  id: "f-1", title: "Customs Code", edition: "2019 Edition", source: { kind: "blob", blob: new Blob([]) },
  place: { shelf: "own", id: "f-1" }, onDownload: vi.fn(), onClose: vi.fn(), ...over,
});
const at = "/reference/reading/own/f-1";
const kept = (page: number | null, chapters: unknown = [{ title: "Title I", page: 1, depth: 0 }, { title: "Title II", page: 3, depth: 0 }], highlights: Highlight[] = []) => ({ [at]: { page, chapters, highlights } });
const show = (p: ReaderProps, routes = kept(null)) => renderScreen(<Reader {...p} />, { routes });
const pageBox = () => screen.findByRole<HTMLInputElement>("textbox", { name: "Go to Page" });
const onPage = async (n: number) => waitFor(async () => expect((await pageBox()).value).toBe(String(n)));

const size = { clientWidth: 1000, clientHeight: 800 };
beforeEach(() => {
  openPdf.mockReset().mockResolvedValue({ doc: pdfOf(WORDS), close: vi.fn() });
  outline.mockReset().mockResolvedValue(null);
  localStorage.clear();
  wrote.length = 0;
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as never;
  for (const [k, v] of Object.entries(size)) Object.defineProperty(HTMLElement.prototype, k, { configurable: true, value: v });
});
afterEach(() => {
  for (const k of Object.keys(size)) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
});

describe("a page that is a picture", () => {
  it("lays the words read on it over the picture, a line at a time, to select and to find", async () => {
    openPdf.mockResolvedValue({ doc: pdfOf([""], true), close: vi.fn() });
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ measureText: (t: string) => ({ width: t.length * 50 }), drawImage: vi.fn() })) as never;
    const at0 = { y: 1000, w: 900, h: 200 };
    const scanWords = vi.fn(async () => [{ text: "Customs", x: 1000, line: 0, ...at0 }, { text: "duty", x: 2000, line: 0, ...at0 }, { text: "is", x: 1000, line: 1, ...at0 }]);
    show(props({ scanWords }));
    const word = await screen.findByText("Customs");
    expect(scanWords).toHaveBeenCalledWith(1);
    expect(word.style.left).toBe("10%");
    expect(word.parentElement!.textContent).toBe("Customs dutyis");
  });
});

describe("where it opens", () => {
  it("at the page this person left, and at the first one when they never read it", async () => {
    const { unmount } = show(props(), kept(3));
    await screen.findByText("of 3");
    await onPage(3);
    expect(screen.getByRole("button", { name: /Title II/ })).toHaveAttribute("aria-current", "true");
    unmount();
    show(props());
    await screen.findByText("of 3");
    await onPage(1);
  });

  it("at the page of the link, wherever they were", async () => {
    show(props({ page: 2 }), kept(3));
    await screen.findByText("of 3");
    await onPage(2);
  });

  it("with the sentence of the link lit on its page", async () => {
    const search = vi.fn(async () => [{ page: 1, count: 1 }, { page: 2, count: 1 }]);
    show(props({ page: 2, words: "The goods are declared.", search }), kept(3));
    expect(await screen.findByText("2 of 2")).toBeInTheDocument();
    expect(search).toHaveBeenCalledWith("The goods are declared.", expect.anything());
    expect(screen.getByRole("textbox", { name: "Search in this text" })).toHaveValue("The goods are declared.");
  });

  it("keeps the page they leave from, and nothing when they did not move", async () => {
    const { unmount } = show(props());
    await userEvent.click(await screen.findByRole("button", { name: /Title II/ }));
    await onPage(3);
    unmount();
    expect(wrote).toEqual([[at, { page: 3 }]]);
    const second = show(props(), kept(2));
    await onPage(2);
    second.unmount();
    expect(wrote).toHaveLength(1);
  });
});

describe("chapters and pages", () => {
  it("reads the PDF's own chapters for a file of the Library, and says when there are none", async () => {
    outline.mockResolvedValue([{ title: "Annex", dest: [{ num: 1, gen: 0 }], items: [] }, { title: "Broken", dest: null, items: [] }]);
    show(props({ place: { shelf: "vault", id: "v-1" } }), { "/reference/reading/vault/v-1": { page: null, chapters: null, highlights: [] } } as never);
    await userEvent.click(await screen.findByRole("button", { name: /Annex/ }));
    await onPage(2);
    expect(screen.queryByText("Broken")).toBeNull();
  });

  it("goes to a page typed in, never past the last", async () => {
    show(props(), kept(null, []));
    expect(await screen.findByText(/no list of chapters/)).toBeInTheDocument();
    await screen.findByText("of 3");
    await userEvent.type(await pageBox(), "99{Enter}");
    await onPage(3);
    expect(screen.getByRole("button", { name: "Next Page" })).toBeDisabled();
  });
});

describe("search", () => {
  const look = async (q: string) => userEvent.type(await screen.findByRole("textbox", { name: "Search in this text" }), q);

  it("counts the words over the pages and walks through them", async () => {
    show(props());
    await screen.findByText("of 3");
    await look("duty");
    expect(await screen.findByText("1 of 3")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next Match" }));
    expect(screen.getByText("2 of 3")).toBeInTheDocument();
    await onPage(3);
    await userEvent.click(screen.getByRole("button", { name: "Previous Match" }));
    await onPage(1);
  });

  it("goes down to the next word when it is on the page already open", async () => {
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ measureText: (t: string) => ({ width: t.length * 50 }), drawImage: vi.fn() })) as never;
    openPdf.mockResolvedValue({ doc: pdfOf([""], true), close: vi.fn() });
    const duty = (line: number, y: number) => ({ text: "duty", x: 1000, y, w: 900, h: 200, line });
    // jsdom lays nothing out: the page is 1000 by 1000, and a word stands where its line was read.
    const box = (top: number, width: number, height: number) => ({ left: 0, top, width, height }) as DOMRect;
    const page = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(box(0, 1000, 1000));
    const ofRange = Range.prototype.getBoundingClientRect;
    Range.prototype.getBoundingClientRect = function at(this: Range) {
      return box(parseFloat(this.startContainer.parentElement!.style.top) * 10, 80, 20);
    };
    try {
      show(props({ scanWords: async () => [duty(0, 1000), duty(1, 8000)], search: async () => [{ page: 1, count: 2 }] }));
      const desk = await screen.findByRole("region", { name: "Customs Code" });
      await look("duty");
      expect(await screen.findByText("1 of 2")).toBeInTheDocument();
      await waitFor(() => expect(desk.querySelectorAll("[data-found]")).toHaveLength(2));
      const first = desk.scrollTop;
      await userEvent.click(screen.getByRole("button", { name: "Next Match" }));
      expect(screen.getByText("2 of 2")).toBeInTheDocument();
      expect(desk.scrollTop).toBeGreaterThan(first + 500);
    } finally {
      page.mockRestore();
      Range.prototype.getBoundingClientRect = ofRange;
    }
  });

  it("asks the server where it holds the words, and starts from the page being read", async () => {
    const search = vi.fn().mockResolvedValue([{ page: 1, count: 4 }, { page: 3, count: 1 }]);
    show(props({ search }), kept(2));
    await onPage(2);
    await look("duty");
    expect(await screen.findByText("5 of 5")).toBeInTheDocument();
    expect(search).toHaveBeenCalledWith("duty", expect.any(AbortSignal));
  });

  it("never says Not Found of a scan", async () => {
    openPdf.mockResolvedValue({ doc: pdfOf(["", ""]), close: vi.fn() });
    show(props());
    await screen.findByText("of 2");
    await look("duty");
    expect(await screen.findByText("This text is a scan, so its words cannot be searched yet.")).toBeInTheDocument();
    expect(screen.queryByText("Not Found")).toBeNull();
  });

  it("says why the search is not ready, and leaves the text to be read", async () => {
    show(props({ noSearch: "Search is being prepared. You can read in the meantime." }));
    await screen.findByText("of 3");
    expect(screen.getByText(/Search is being prepared/)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Search in this text" })).toBeDisabled();
  });
});

describe("around the text", () => {
  it("leaves the search on the first Escape and the reader on the next", async () => {
    const p = props();
    show(p);
    await screen.findByText("of 3");
    await userEvent.type(screen.getByRole("textbox", { name: "Search in this text" }), "duty{Escape}");
    expect(p.onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Search in this text" })).toHaveValue("");
    await userEvent.keyboard("{Escape}");
    expect(p.onClose).toHaveBeenCalledOnce();
  });

  it("has the keyboard as soon as it opens, for the pages and for Ctrl+F", async () => {
    show(props());
    await screen.findByText("of 3");
    await waitFor(() => expect(screen.getByRole("region", { name: "Customs Code" })).toHaveFocus());
    await userEvent.keyboard("{Control>}f{/Control}");
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Search in this text" })).toHaveFocus());
  });

  it("keeps dark pages for next time", async () => {
    const { unmount } = show(props());
    await userEvent.click(await screen.findByRole("button", { name: "Dark Pages" }));
    unmount();
    show(props());
    expect(await screen.findByRole("button", { name: "Dark Pages" })).toHaveAttribute("aria-pressed", "true");
  });

  it("says why a file does not open, with the file itself to download", async () => {
    openPdf.mockRejectedValue(Object.assign(new Error("x"), { name: "PasswordException" }));
    const p = props();
    show(p);
    expect(await screen.findByText(/locked with a password/)).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Download" }));
    expect(p.onDownload).toHaveBeenCalled();
  });

  it("is a named window with nothing a screen reader trips on", async () => {
    show(props());
    await screen.findByText("of 3");
    const dialog = screen.getByRole("dialog", { name: "Customs Code" });
    expect(await axe(dialog)).toHaveNoViolations();
  });
});

describe("My Notes beside the page", () => {
  const page = (html: string) => {
    const el = document.createElement("div");
    el.innerHTML = html;
    document.body.append(el);
    return el;
  };
  const select = (from: Node, a: number, to: Node, b: number) => document.getSelection()!.setBaseAndExtent(from, a, to, b);
  Range.prototype.getClientRects ??= () => [] as never;
  Range.prototype.getBoundingClientRect ??= () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }) as never;

  it("reads what is selected as it is said: lines run on, cut words are whole, and the page it starts on", () => {
    const el = page('<div data-page="4"><p>not words</p><div data-words><span>The decla-</span><br><span>ration of </span><span>goods</span><br><span>is due</span></div></div><div data-page="5"><div data-words><span>next page</span></div></div>');
    const spans = [...el.querySelectorAll("span")].map((x) => x.firstChild!);
    select(spans[0], 4, spans[3], 2);
    expect(selectedIn(el)).toMatchObject({ text: "declaration of goods is", page: 4 });
    select(spans[3], 0, spans[4], 4);
    expect(selectedIn(el)).toMatchObject({ page: 4 });
    select(el.querySelector("p")!.firstChild!, 0, el.querySelector("p")!.firstChild!, 3);
    expect(selectedIn(el)).toBeNull();
    document.getSelection()!.removeAllRanges();
    el.remove();
  });

  it("keeps the hyphen a word is written with, and quotes in the language of the sentence", () => {
    expect(asSaid("il peut-\nêtre déposé, sous-\ntraitant, la marchan-\ndise")).toBe("il peut-être déposé, sous-traitant, la marchandise");
    expect(quoted("La déclaration est déposée dans le délai fixé par la douane.")).toBe("«\u00a0La déclaration est déposée dans le délai fixé par la douane.\u00a0»");
    expect(quoted("The declaration shall be lodged with the customs office.")).toBe("“The declaration shall be lodged with the customs office.”");
    expect(quoted("“Already”")).toBe("“Already”");
  });

  afterEach(resetNotes);

  it("opens and closes with its button, and Escape in it leaves the text open", async () => {
    const p = props();
    show(p, { ...kept(null), "/my-notes?view=notes": { notes: [], starred: [], next: null }, "/my-notes": { notes: [], starred: [], next: null } } as never);
    await screen.findByText("of 3");
    const button = screen.getByRole("button", { name: "My Notes" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(button);
    const panel = await screen.findByRole("complementary", { name: "My Notes" }, { timeout: 20_000 });
    await userEvent.click(within(panel).getByRole("textbox", { name: "Title" }));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "My Notes" })).toBeNull());
    expect(p.onClose).not.toHaveBeenCalled();
  }, 30_000);

  it("turns to the page of a line that leads to this text", async () => {
    const linkTo = (n: number) => `/library/documents?focus=x&page=${n}`;
    const { unmount } = show(props({ linkTo }));
    await screen.findByText("of 3");
    act(() => void expect(turnTo(linkTo(3))).toBe(true));
    await onPage(3);
    expect(turnTo("/library/documents?focus=y&page=2")).toBe(false);
    // What Praxis AI found: the page, and its sentence looked for on it.
    expect(textBeingRead()).toBe("f-1");
    act(() => void expect(turnTo(`${linkTo(2)}&find=The%20goods`)).toBe(true));
    await onPage(2);
    expect(screen.getByRole("textbox", { name: "Search in this text" })).toHaveValue("The goods");
    unmount();
    expect(turnTo(linkTo(1))).toBe(false);
    expect(textBeingRead()).toBeNull();
  });
});

describe("highlights", () => {
  const H = (id: string, page: number, over: Partial<Highlight> = {}): Highlight => ({ highlight_id: id, page, colour: "yellow", words: `Words ${id}`, areas: [[page, 1000, 2000, 5000, 100]], ...over });
  const openList = async () => {
    await screen.findByText("of 3");
    await userEvent.click(screen.getByRole("radio", { name: "Highlights" }));
  };
  const sent = () => wrote.filter(([p]) => p.includes("highlights"));

  it("lists this person's own in the order of the pages, and goes to the one pressed", async () => {
    show(props(), kept(null, [], [H("b", 3), H("a", 1)]));
    await openList();
    expect(screen.getAllByText(/^Words /).map((x) => x.textContent)).toEqual(["Words a", "Words b"]);
    await userEvent.click(screen.getByRole("button", { name: /Words b/ }));
    await onPage(3);
  });

  it("changes its colour and removes it from the list, and brings it back", async () => {
    // A menu that closes leaves the page unpressable for a moment, here for good.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    show(props(), kept(null, [], [H("a", 1)]));
    await openList();
    await user.click(screen.getByRole("button", { name: "Highlight Actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Highlight in Pink" }));
    expect(sent()).toEqual([["/reference/reading/highlights/a", { colour: "pink" }]]);
    await user.click(screen.getByRole("button", { name: "Highlight Actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove Highlight" }));
    expect(await screen.findByText(/choose a colour/)).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(screen.getByText("Words a")).toBeInTheDocument();
    expect(sent()[2]).toEqual([`${at}/highlights`, { ...H("a", 1, { colour: "pink" }), replaces: [] }]);
  });

  it("offers none on a file outside the Library, and says so when they did not arrive", async () => {
    const { unmount } = show(props({ place: undefined }));
    await screen.findByText("of 3");
    expect(screen.queryByRole("radio", { name: "Highlights" })).toBeNull();
    unmount();
    show(props(), {} as never);
    await openList();
    expect(await screen.findByText(/did not arrive/)).toBeInTheDocument();
  });

  it("is one box for each line, and two for two columns", () => {
    expect(linesOf([[1, 1000, 2000, 300, 100], [1, 1320, 2010, 400, 100], [1, 1000, 2150, 300, 100], [1, 6000, 2150, 300, 100], [2, 6310, 2150, 300, 100]])).toEqual([
      [1, 1000, 2000, 720, 110], [1, 1000, 2150, 300, 100], [1, 6000, 2150, 300, 100], [2, 6310, 2150, 300, 100],
    ]);
  });

  it("answers a press with the one on top", () => {
    const list = [H("under", 1), H("over", 1, { areas: [[1, 2000, 2000, 500, 100]] })];
    expect([highlightAt(list, 1, 2100, 2050)?.highlight_id, highlightAt(list, 1, 1100, 2050)?.highlight_id, highlightAt(list, 2, 1100, 2050), highlightAt(list, 1, 1100, 2150)]).toEqual(["over", "under", null, null]);
    expect(highlightAt(list, 1, 1100, 2150, 80)?.highlight_id).toBe("under");
  });
});

describe("Listen", () => {
  type Said = { text: string; lang: string; voice?: { name: string }; onend: () => void; onerror: (e: { error: string }) => void };
  const speech = (voices = [{ lang: "en-GB", name: "Google", localService: false }, { lang: "en-GB", name: "Hazel", localService: true }, { lang: "fr-FR", name: "Hortense", localService: true }]) => {
    const said: Said[] = [];
    vi.stubGlobal("speechSynthesis", { cancel: vi.fn(), speak: (u: Said) => u.text && said.push(u), getVoices: () => voices });
    vi.stubGlobal("SpeechSynthesisUtterance", class {
      lang = "";
      onend = null;
      onerror = null;
      constructor(public text: string) {}
    });
    return said;
  };
  const LAW = ["All the goods shall be declared at the office. It is done by the owner of the goods.", "Toutes les marchandises sont déclarées au bureau de la douane par le propriétaire."];
  const press = async (name: string) => userEvent.click(await screen.findByRole("button", { name }));
  const spoken = async (said: Said[], n: number) => {
    await waitFor(() => expect(said).toHaveLength(n));
    return said[n - 1];
  };
  afterEach(() => vi.unstubAllGlobals());

  it("reads each page with the voice of its language, one after the other, to the end", async () => {
    openPdf.mockResolvedValue({ doc: pdfOf(LAW), close: vi.fn() });
    const said = speech();
    show(props({ language: "both" }));
    await screen.findByText("of 2");
    await press("Listen");
    const first = await spoken(said, 1);
    expect(first).toMatchObject({ text: "All the goods shall be declared at the office.", lang: "en-GB", voice: { name: "Hazel" } });
    expect(screen.getByText("Reading page 1 aloud")).toBeInTheDocument();
    act(() => first.onend());
    const second = await spoken(said, 2);
    act(() => second.onend());
    const third = await spoken(said, 3);
    expect(third).toMatchObject({ text: LAW[1], lang: "fr-FR", voice: { name: "Hortense" } });
    await onPage(2);
    act(() => third.onend());
    await waitFor(() => expect(screen.queryByRole("region", { name: "Reading Aloud" })).toBeNull());
    expect(screen.getByRole("button", { name: "Listen" })).toHaveAttribute("aria-pressed", "false");
  });

  it("pauses in a sentence and says it again, and stops for good", async () => {
    openPdf.mockResolvedValue({ doc: pdfOf(LAW), close: vi.fn() });
    const said = speech();
    show(props());
    await screen.findByText("of 2");
    await press("Listen");
    const first = await spoken(said, 1);
    await press("Pause");
    expect(screen.getByText("Paused on page 1")).toBeInTheDocument();
    act(() => first.onerror({ error: "canceled" }));
    expect(said).toHaveLength(1);
    await press("Go On");
    expect((await spoken(said, 2)).text).toBe(first.text);
    await press("Stop");
    act(() => said[1].onend());
    expect(screen.queryByRole("region", { name: "Reading Aloud" })).toBeNull();
    expect(said).toHaveLength(2);
  });

  it("is quiet once the reader is closed", async () => {
    openPdf.mockResolvedValue({ doc: pdfOf(LAW), close: vi.fn() });
    const said = speech();
    const { unmount } = show(props());
    await screen.findByText("of 2");
    await press("Listen");
    await spoken(said, 1);
    unmount();
    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
    said[0].onend();
    expect(said).toHaveLength(1);
  });

  it("says when there are no words to read, and reads those of a scan", async () => {
    openPdf.mockResolvedValue({ doc: pdfOf(["", ""]), close: vi.fn() });
    const said = speech();
    const { unmount } = show(props());
    await screen.findByText("of 2");
    await press("Listen");
    expect(await screen.findByText("There are no words to read aloud here.")).toBeInTheDocument();
    unmount();
    const at0 = { y: 0, w: 9, h: 9 };
    show(props({ language: "fr", scanWords: async (n) => (n === 1 ? [{ text: "Titre", x: 0, line: 0, ...at0 }, { text: "premier", x: 9, line: 0, ...at0 }] : null) }));
    await screen.findByText("of 2");
    await press("Listen");
    expect(await spoken(said, 1)).toMatchObject({ text: "Titre premier", lang: "fr-FR" });
  });

  const GOOGLE = [{ lang: "en-GB", name: "Hazel", localService: true }, { lang: "fr-FR", name: "Google français", localService: false }];
  it("never lets a voice that sends the words away read a document of the company, and says why", async () => {
    openPdf.mockResolvedValue({ doc: pdfOf(LAW), close: vi.fn() });
    const said = speech(GOOGLE);
    show(props({ language: "both" }));
    await screen.findByText("of 2");
    await press("Listen");
    // English has a voice of its own here: it is read, as far as the French.
    const first = await spoken(said, 1);
    expect(first.voice?.name).toBe("Hazel");
    act(() => first.onend());
    const second = await spoken(said, 2);
    act(() => second.onend());
    expect(await screen.findByText("This device has no French voice of its own. Reading this document with another one would send its words outside the company.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Reading Aloud" })).toBeNull();
    expect(said).toHaveLength(2);
  });

  it("does not leave the voice to the browser when it lists none", async () => {
    openPdf.mockResolvedValue({ doc: pdfOf(LAW), close: vi.fn() });
    const said = speech([]);
    show(props());
    await screen.findByText("of 2");
    await press("Listen");
    expect(await screen.findByText(/no English voice of its own/, {}, { timeout: 4000 })).toBeInTheDocument();
    expect(said).toHaveLength(0);
  });

  it("lets any voice read a text that is public", async () => {
    openPdf.mockResolvedValue({ doc: pdfOf([LAW[1]]), close: vi.fn() });
    const said = speech(GOOGLE);
    show(props({ language: "fr", publicWords: true }));
    await screen.findByText("of 1");
    await press("Listen");
    expect(await spoken(said, 1)).toMatchObject({ text: LAW[1], voice: { name: "Google français" } });
  });

  it("is not offered by a browser with no voice", async () => {
    show(props());
    await screen.findByText("of 3");
    expect(screen.queryByRole("button", { name: "Listen" })).toBeNull();
  });
});
