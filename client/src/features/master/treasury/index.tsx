/**
 * Master data → Treasury — the rich master-detail replacement for the old
 * flat "Bank accounts" table under Settings.
 *
 * The left rail is the list of treasury accounts (Bank / Cash / Petty Cash /
 * MTN MoMo / Orange Money / anything the treasurer added). Right rail is the
 * full 360 dossier. Same shape as Corporate entities and the Client / Supplier
 * masters, so the shell is a `SplitPane` with the same `storageKey` semantics.
 *
 * Above the list, a compact bar shows the category chips (with counts) and a
 * "+ New category" that opens the NewCategoryModal without leaving the page —
 * critical for the "Airtel arrives with SmartCash and we add it in five
 * seconds" flow.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { IndexRow } from "@/components/ui/index-row";
import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pill, type Tone } from "@/components/ui/pill";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { SplitPane } from "@/components/ui/split-pane";
import { isDesktopNow } from "@/lib/use-media-query";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { pageShell } from "@/lib/layout";
import { useListPaged, useRefresh, errMsg } from "@/lib/use-resource";
import { cell } from "@/lib/format";
import * as api from "@/lib/treasury-api";
import { TreasuryDossier } from "./dossier";
import { AccountModal } from "./account-modal";
import { NewCategoryModal } from "./new-category-modal";
import { Pagination } from "@/components/ui/pagination";
import { useCan } from "@/lib/route-access";

const KIND_TONE: Record<string, Tone> = {
  BANK: "blue",
  CASH: "ok",
  MOMO: "orange",
};

export function TreasuryMasterPage() {
  const can = useCan("MOD-09");
  const reload = useRefresh();
  const [page, setPage] = React.useState(0);
  const pageSize = 20;
  const [catFilter, setCatFilter] = React.useState<string>("");
  const [q, setQ] = React.useState("");
  const [debouncedQ, setDebouncedQ] = React.useState("");

  React.useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(q);
      setPage(0);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const paged = useListPaged<api.TreasuryAccountRich>("/treasury-accounts", {
    page,
    pageSize,
    search: debouncedQ || undefined,
    category_id: catFilter || undefined,
  });

  const [cats, setCats] = React.useState<api.TreasuryCategory[] | null>(null);
  const [selId, setSelId] = React.useState<string | null>(null);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [newCatOpen, setNewCatOpen] = React.useState(false);
  const [rowError, setRowError] = React.useState<string | null>(null);
  const [params, setParams] = useSearchParams();

  React.useEffect(() => {
    let cancelled = false;
    api
      .listCategories()
      .then((r) => {
        if (!cancelled) setCats(r);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const accts = React.useMemo(() => paged.rows || [], [paged.rows]);

  // Opens the first account beside a desktop's detail pane — never on a
  // phone, where it is a full-screen sheet over the list (SplitPane onClose).
  // A deep link (`?open=`, below) still opens its account on either.
  React.useEffect(() => {
    if (!selId && accts.length && isDesktopNow())
      setSelId(accts[0].treasury_account_id);
  }, [accts, selId]);

  // /master/treasury-accounts?open=<id> deep-links from other screens.
  const openId = params.get("open");
  React.useEffect(() => {
    if (!openId) return;
    setSelId(openId);
    params.delete("open");
    setParams(params, { replace: true });
  }, [openId, params, setParams]);

  const countByCat = React.useMemo(() => {
    const m: Record<string, number> = {};
    for (const a of accts)
      if (a.category_id) m[a.category_id] = (m[a.category_id] || 0) + 1;
    return m;
  }, [accts]);

  const selected =
    accts.find((a) => a.treasury_account_id === selId) || null;

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Master Data" to="/master" />}
        title="Treasury"
        description="Bank, cash, petty-cash and mobile-money accounts. Every account owns an auto-minted class-5 CoA leaf, so balances, statements and reconciliation come from one source of truth."
        action={
          can("create") && <Button onClick={() => setCreateOpen(true)}>{tr("New account")}</Button>
        }
      />
      <HubTabs />

      {/* Category chips + "+ New category" */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 mb-2">
        <button
          onClick={() => { setCatFilter(""); setPage(0); }}
          className={`rounded-full px-3 py-1 text-xs ${catFilter === "" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground"}`}
        >
          All ({paged.total ?? accts.length})
        </button>
        {(cats || [])
          .filter((c) => c.is_active)
          .map((c) => (
            <button
              key={c.treasury_category_id}
              onClick={() => { setCatFilter(c.treasury_category_id); setPage(0); }}
              className={`rounded-full px-3 py-1 text-xs ${catFilter === c.treasury_category_id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground"}`}
            >
              {c.label} ({countByCat[c.treasury_category_id] || 0})
            </button>
          ))}
        {can("create") && (
          <div className="ml-auto">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setNewCatOpen(true)}
            >
              + New category
            </Button>
          </div>
        )}
      </div>

      {rowError && <ErrorState message={rowError} />}

      {paged.error ? (
        <ErrorState message={paged.error} />
      ) : (
        <SplitPane
          storageKey="master.treasury-accounts"
          label="Treasury list width"
          defaultSize={320}
          min={260}
          max={480}
          activeKind={tr("Treasury account")}
          active={!!selected}
          onClose={() => setSelId(null)}
          sheetTitle={selected?.label}
        >
          <div className="space-y-2">
            <Input
              placeholder="Search label / IBAN / MoMo…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <div className="space-y-1 rounded-lg border p-1 lg:max-h-[70vh] lg:overflow-auto">
              {paged.loading ? (
                <LoadingRow label="Loading accounts…" />
              ) : accts.length === 0 ? (
                <div className="p-3">
                  <EmptyState
                    title="No accounts"
                    hint={
                      catFilter
                        ? "No accounts in this category yet."
                        : can("create")
                          ? "Add a bank, cash, petty-cash or mobile-money account."
                          : undefined
                    }
                  />
                </div>
              ) : (
                accts.map((a) => {
                  const id = a.treasury_account_id;
                  const sel = id === selId;
                  return (
                    <IndexRow
                      key={id}
                      selected={sel}
                      onClick={() => setSelId(id)}
                      className="flex-col gap-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate font-medium">
                          {cell(a.label)}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          {a.is_primary && <Pill tone="blue">★</Pill>}
                          {(a.docs_expiring ?? 0) > 0 && (
                            <span
                              title={tr("Documents expired or expiring within 60 days")}
                            >
                              <Pill tone="bad">
                                {`${a.docs_expiring} ${tr("to renew")}`}
                              </Pill>
                            </span>
                          )}
                          {a.is_verified ? (
                            <Pill tone="ok">✓</Pill>
                          ) : (
                            <Pill tone="warn">?</Pill>
                          )}
                          <Pill tone={KIND_TONE[a.kind] || "mute"}>
                            {a.kind}
                          </Pill>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="micro text-muted-foreground truncate">
                          {a.category_label || "—"} ·{" "}
                          <code className="rounded bg-muted px-1">
                            {cell(a.coa_code)}
                          </code>
                        </span>
                        <span className="micro text-muted-foreground shrink-0">
                          {cell(a.currency)}
                        </span>
                      </div>
                    </IndexRow>
                  );
                })
              )}
            </div>
            <Pagination
              page={page}
              pageSize={pageSize}
              total={paged.total}
              onPageChange={setPage}
            />
          </div>
          {selected ? (
            <TreasuryDossier
              id={selected.treasury_account_id}
              onChanged={reload}
            />
          ) : (
            <EmptyState
              title="No account selected"
              hint="Pick an account from the list to see its 360."
            />
          )}
        </SplitPane>
      )}

      <AccountModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSaved={(created) => {
          reload();
          setSelId(created.treasury_account_id);
        }}
      />
      <NewCategoryModal
        open={newCatOpen}
        onClose={() => setNewCatOpen(false)}
        onCreated={async () => {
          try {
            const r = await api.listCategories();
            setCats(r);
          } catch (e) {
            setRowError(errMsg(e));
          }
        }}
      />
    </section>
  );
}

// Re-export the dossier route wrapper for the deep-link path.
export { TreasuryDossierPage } from "./dossier";
