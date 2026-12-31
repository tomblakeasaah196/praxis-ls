/**
 * No list stops at fifty without a way to the rest (owner, 30/12/2026).
 *
 * The server sends a register fifty rows at a time unless it is asked for more
 * (`page()`, src/shared/db/query-helpers.js). A screen that asks for "/clients"
 * therefore gets the first fifty and nothing says there are others: that is how
 * the 51st client could not be put on a receipt, nor the 51st supplier on a
 * purchase order, and how Settings showed 50 of our 54 document types.
 *
 * So a read of a register says how many rows it wants. Three ways:
 *
 *   - a field to choose from: `<ClientSelect>` and its family, `<SearchSelect>`;
 *   - any other list: `pageUrl()` + `useMorePages()` + `<LoadMore>`, or
 *     `useListPaged()` for a table with its pages;
 *   - a short list of ours, wanted whole: `?limit=200`.
 *
 * The registers are read from the server's own files, so a new one is covered
 * the day it lands. A list below a register (`/smartcomm/channels`) is not in
 * its module's address: those that send fifty are named in PAGED_TOO.
 */
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const CLIENT = path.resolve(__dirname, "..");
const MODULES = path.resolve(__dirname, "../../../src/modules");

/** Lists of fifty that are not their module's own address (read on a real database, 30/12/2026). */
const PAGED_TOO = [
  "/ai/conversations", "/cost-tracking/portfolio", "/mail/connections", "/mail/drafts", "/mail/threads",
  "/purchase-requests/mine", "/regie/mine", "/smartcomm/channels", "/smartcomm/colleagues", "/vacancies/talent-pool",
  "/workspace/alerts", "/workspace/tasks",
];

/** Answered whole, or two hundred at a time and more, whatever is asked. */
const SENT_WHOLE = new Set([
  "/approval-chains", "/approvals", "/chart-of-accounts", "/compliance", "/currencies", "/field-visibility", "/rate-providers",
  "/roles", "/service-types",
]);

/**
 * Reads that may stop at fifty, each with why nobody misses the rest. The key
 * is the address, or the name of the shared read and the file that calls it.
 */
const FIFTY_IS_ENOUGH: Record<string, string> = {
  "/entities": "the company's own legal entities: a handful",
  "/notifications components/notification-bell.tsx": "the bell shows the last eight; the page beside it has them all",
  "/mail/connections": "the mailboxes one person connected",
  "/regie/mine": "the cash one person still has to account for",
  "/workspace/alerts": "Today shows the latest few, and links to every one",
  "listTasks features/workspace/hooks.ts": "nothing asks for useTaskList: the Tasks page reads its pages",
  "listAppraisals features/hr/employee-360.tsx": "one person's: a few a year at most",
  "listContracts features/hr/employee-360.tsx": "one person's",
  "listContracts features/hr/new-contract.tsx": "one person's",
  "listSanctions features/hr/employee-360.tsx": "one person's",
  "listQuotations features/costing/create-quotation.tsx": "the quotations of one costing",
  "listQuotations features/sales/old-links.tsx": "the quotations made from one old proposal",
  "listLocations features/wms/locations.tsx": "nothing draws this file any more: Warehouse › Locations took its place",
};

function files(dir: string, keep: (name: string) => boolean, out: string[] = []): string[] {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) files(p, keep, out);
    else if (keep(f.name)) out.push(p);
  }
  return out;
}

/** The address of every module whose list is paged. */
function registers(): Set<string> {
  const found = new Set(PAGED_TOO);
  const folders = new Map<string, string[]>();
  for (const f of files(MODULES, (n) => n.endsWith(".js"))) {
    const dir = path.dirname(f);
    folders.set(dir, [...(folders.get(dir) ?? []), f]);
  }
  for (const inside of folders.values()) {
    const text = inside.map((f) => fs.readFileSync(f, "utf8")).join("\n");
    const base = text.match(/\bbasePath:\s*"([^"]+)"/)?.[1];
    if (!base || !/\b(?:page|makeRepo|partyList\.\w+)\(|_shared\/registry"/.test(text)) continue;
    if (base !== "/") found.add(base);
    // Mounted at the root: each of its lists is an address of its own ("/users", "/treasury-accounts").
    else for (const m of text.matchAll(/router\.(?:get|use)\(\s*"(\/[a-z-]+)"/g)) found.add(m[1]);
  }
  return found;
}

type Source = { file: string; text: string; imports: string };
/** A file without its comments and imports, its lines where they were: neither reads anything. */
function source(file: string, raw: string): Source {
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  const said = raw.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/^\s*\/\/.*$/gm, blank);
  const IMPORT = /^import\b[^;]*;/gm;
  return { file, text: said.replace(IMPORT, blank), imports: (said.match(IMPORT) ?? []).join("\n") };
}

/** What stands between the "(" at `open` and its own ")". */
function args(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

type Cut = { key: string; address: string; at: string };
/** Every read of a register that names no number of rows: the key it is excused by, and where it is. */
function cutReads(sources: Source[], regs: Set<string>): Cut[] {
  const found: Cut[] = [];
  const where = ({ file, text }: Source, at: number) => `${file}:${text.slice(0, at).split("\n").length}`;
  for (const read of sources) {
    const { file, text } = read;
    const named = new Map([...text.matchAll(/\bconst ([A-Z_]+) = "(\/[^"]*)"/g)].map((m) => [m[1], m[2]]));
    for (const m of text.matchAll(/\b(useList|tenant)((?:<(?:[^()<>]|<[^<>]*>)*>)?)\(/g)) {
      const said = args(text, m.index! + m[0].length - 1).trim();
      // `tenant` reads one record or writes one, unless it is told of a list.
      if (m[1] === "tenant" && (!/\[\]>$/.test(m[2]) || /\bmethod:/.test(said))) continue;
      if (/\blimit\b/.test(said)) continue;
      // An address of its own, first or after a condition: `is("sla") ? "/operations" : null`.
      const literal = said.match(/(?:^|[?:]|&&|\|\|)\s*["'`](\/[^"'`]*)/)?.[1] ?? named.get(said.match(/^([A-Z_]+)\b/)?.[1] ?? "") ?? "";
      // "/clients/${id}/files" is one client's; "/clients${filters}" is the register.
      const address = literal.split(/[?$]/)[0];
      if (!regs.has(address) || SENT_WHOLE.has(address)) continue;
      const before = text.slice(0, m.index!);
      const shared = /api\.ts$/.test(file) && [...before.matchAll(/^export (?:const|(?:async )?function) (\w+)/gm)].at(-1)?.[1];
      if (m[1] === "useList" || !shared) {
        found.push({ key: `${address} ${file}`, address, at: where(read, m.index!) });
        continue;
      }
      // A shared read takes its filters from who calls it: each call says how many, or none does.
      const home = path.basename(file, ".ts");
      for (const caller of sources.filter((s) => s.file === file || s.imports.includes(`/${home}"`)))
        // Called, or handed over to be called with nothing: `useResource(loadClients, [])`.
        for (const call of caller.text.matchAll(new RegExp(`(?<!export const |function )\\b${shared}\\b(\\(?)`, "g"))) {
          if (call[1] && /\blimit\b/.test(args(caller.text, call.index! + call[0].length - 1))) continue;
          found.push({ key: `${shared} ${caller.file}`, address, at: where(caller, call.index!) });
        }
    }
  }
  return found;
}

const SOURCES = files(CLIENT, (n) => /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n)).map((f) =>
  source(path.relative(CLIENT, f).replace(/\\/g, "/"), fs.readFileSync(f, "utf8")),
);

describe("every list has a way to its last row", () => {
  const regs = registers();
  const excused = (cut: Cut) => [cut.key, cut.address].find((k) => k in FIFTY_IS_ENOUGH);

  it("knows the registers from the server's own files", () => {
    expect(regs.size).toBeGreaterThan(70);
    for (const known of ["/clients", "/suppliers", "/supplier-types", "/employees", "/operations", "/vehicles", "/party-document-types", "/treasury-accounts"]) {
      expect([...regs]).toContain(known);
    }
  });

  it("is asked for by every screen that reads a register", () => {
    const cut = cutReads(SOURCES, regs).filter((c) => !excused(c));
    expect(
      cut.map((c) => `${c.at} reads ${c.address}`),
      "These stop at the first 50 rows and never say so. Use <SearchSelect> or a <ClientSelect> of its family for a field, " +
        "pageUrl + useMorePages + <LoadMore> for a list, or ?limit=200 for a short list of ours.",
    ).toEqual([]);
  });

  it("excuses nothing that no longer needs it", () => {
    const used = new Set(cutReads(SOURCES, regs).map(excused));
    expect(Object.keys(FIFTY_IS_ENOUGH).filter((k) => !used.has(k))).toEqual([]);
  });

  it("sees a short read however it is written", () => {
    const seen = (text: string, ...more: Source[]) =>
      cutReads([source("features/x.tsx", text), ...more], new Set(["/clients"])).map((c) => c.key);
    const shared = source("lib/x-api.ts", 'export const listClients = (q?: Q) => tenant<Client[]>(`/clients${qs(q)}`);');
    const uses = (call: string, from = "@/lib/x-api") => `import { listClients } from "${from}";\n${call}`;
    expect(seen('const { rows } = useList<Client>("/clients");')).toEqual(["/clients features/x.tsx"]);
    expect(seen('const a = useList(open ? "/clients" : null, { sort });')).toEqual(["/clients features/x.tsx"]);
    expect(seen('const a = useList<Client>(is("one", "two") ? "/clients" : null);')).toEqual(["/clients features/x.tsx"]);
    expect(seen('const BASE = "/clients";\nconst a = useList<Client>(BASE, { sort });')).toEqual(["/clients features/x.tsx"]);
    expect(seen('tenant<{ client_id: string }[]>("/clients?active=true")')).toEqual(["/clients features/x.tsx"]);
    expect(seen(uses("useResource(listClients, []);"), shared)).toEqual(["listClients features/x.tsx"]);
    expect(seen(uses("useResource(() => listClients({ active: true }), []);"), shared)).toEqual(["listClients features/x.tsx"]);
    // Says how many, reads one client, writes one, or only talks about it.
    expect(seen(uses("useResource(() => listClients({ limit: 200 }), []);"), shared)).toEqual([]);
    expect(seen(uses("useResource(listClients, []);", "@/lib/other-api"), shared)).toEqual([]);
    expect(seen('useList<Client>("/clients?limit=200");')).toEqual([]);
    expect(seen('useList<Client>(pageUrl("/clients", { q }));')).toEqual([]);
    expect(seen("tenant<Paper[]>(`/clients/${id}/papers`)")).toEqual([]);
    expect(seen('tenant<Client[]>("/clients", { method: "POST", body })')).toEqual([]);
    expect(seen('tenant<Paper[]>(at(id) + "/clients")')).toEqual([]);
    expect(seen('// useList("/clients") gave the first fifty.')).toEqual([]);
    expect(seen("", shared)).toEqual([]);
  });
});
