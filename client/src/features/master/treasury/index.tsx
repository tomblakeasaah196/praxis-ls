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
 * "New Category" that opens the NewCategoryModal without leaving the page —
 * critical for the "Airtel arrives with SmartCash and we add it in five
 * seconds" flow.
 *
 * Money audit of 15/12/2026:
 *   T-01  `?open=<id>` fetches the account on its own when it is not on the page.
 *   T-02  chip counts come from GET /treasury-accounts/summary, the whole register.
 *   T-03  row pills are words, and a row with no category shows nothing for it.
 *   T-04  chips say whether they are pressed.
 *   T-06  an empty company and a search that matched nothing are two states.
 *   D8    a custom category can be edited and deactivated from its chip's menu.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { IndexRow } from "@/components/ui/index-row";
import { SortControl } from "@/components/list-order";
import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pill, type Tone } from "@/components/ui/pill";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { SplitPane } from "@/components/ui/split-pane";
import { IndexList, IndexPane } from "@/components/ui/index-pane";
import { isDesktopNow } from "@/lib/use-media-query";
import { useRecordParam } from "@/app/layout/nav-trail-context";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { pageShell } from "@/lib/layout";
import { useListOrder } from "@/lib/list-order";
import { useListPaged, useRefresh, useResource, errMsg } from "@/lib/use-resource";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { cell, labelOf, num } from "@/lib/format";
import { accountCategoryName } from "@/lib/names";
import { ACCOUNT_KIND } from "./treasury-helpers";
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

  // The main account first, then the newest: no single name says that.
  const { sort, ...order } = useListOrder("/treasury-accounts", "", {
    opensAs: tr("Primary Account First"),
    also: [{ by: "name", label: tr("Name"), as: "name" }],
    restart: () => setPage(0),
  });
  const paged = useListPaged<api.TreasuryAccountRich>("/treasury-accounts", {
    page,
    pageSize,
    search: debouncedQ || undefined,
    category_id: catFilter || undefined,
    sort,
  });

  const [cats, setCats] = React.useState<api.TreasuryCategory[] | null>(null);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [newCatOpen, setNewCatOpen] = React.useState(false);
  const [rowError, setRowError] = React.useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const [editCat, setEditCat] = React.useState<api.TreasuryCategory | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const toast = useToast();

  const loadCats = React.useCallback(async () => {
    try {
      setCats(await api.listCategories());
    } catch (e) {
      /* Class E (degraded read): the list still works without its chips. */
      setRowError(errMsg(e));
    }
  }, []);
  React.useEffect(() => {
    void loadCats();
  }, [loadCats]);

  // T-02: the counts over the whole register, not the 20 rows on this page.
  const summary = useResource(() => api.accountSummary(), []);

  const accts = React.useMemo(() => paged.rows || [], [paged.rows]);

  // Which account is open lives in the URL (`?focus=<id>`), as on Clients: the
  // same one is open again after a sign-in, and the arrows reach it.
  // T-01: an account that is not on this page (an older one, another
  // category) is read on its own, so the deep link never lands on
  // "No account selected". The one last opened is kept too: another page, or
  // another order, must not close it.
  const focusId = params.get("focus");
  const onPage = !!focusId && accts.some((a) => a.treasury_account_id === focusId);
  const focused = useResource(
    () => (focusId && !onPage && paged.rows ? api.getAccount(focusId) : Promise.resolve(null)),
    [focusId, onPage, !!paged.rows],
  );
  const known = React.useMemo(
    () => (focused.data && !onPage ? [...accts, focused.data] : accts),
    [accts, focused.data, onPage],
  );
  const {
    record: selected,
    id: selId,
    open: openAccount,
    openId: openAccountId,
    close,
    preselect,
  } = useRecordParam(known, (a) => a.treasury_account_id);
  React.useEffect(() => {
    if (focused.error) setRowError(focused.error);
  }, [focused.error]);

  // /master/treasury-accounts?open=<id>, as older links have it.
  const openId = params.get("open");
  // Opens the first account beside a desktop's detail pane — never on a
  // phone, where it is a full-screen sheet over the list (SplitPane onClose).
  // A deep link still opens its account on either.
  React.useEffect(() => {
    if (!selId && !openId && accts.length && isDesktopNow()) preselect(accts[0]);
  }, [accts, selId, openId, preselect]);
  React.useEffect(() => {
    if (!openId) return;
    const next = new URLSearchParams(params);
    next.delete("open");
    next.set("focus", openId);
    setParams(next, { replace: true });
  }, [openId, params, setParams]);

  const countByCat = summary.data?.by_category || {};

  const filtering = !!debouncedQ || !!catFilter;
  const refreshAll = () => {
    reload();
    summary.reload();
  };

  async function deactivateCategory(c: api.TreasuryCategory) {
    const ok = await confirm({
      title: tv("Deactivate the {{label}} category?", { label: c.label }),
      body: tr("No new account can be opened in it. Its existing accounts keep working."),
      confirmLabel: tr("Deactivate Category"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.setCategoryActive(c.treasury_category_id, false);
      toast.success(tv("{{label}} deactivated", { label: c.label }));
      if (catFilter === c.treasury_category_id) setCatFilter("");
      await loadCats();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  const chipClass = (on: boolean) =>
    `rounded-full px-3 py-1 text-xs ${on ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground"}`;
  const selectedCat = (cats || []).find((c) => c.treasury_category_id === catFilter) || null;

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Master Data" to="/master" />}
        title={trc("Treasury", "accounts")}
        description={tr("The company's bank, cash, petty cash and Mobile Money accounts. Each one has its own ledger account, so its balance, statement and reconciliation all read the same figures.")}
        action={
          can("create") && <Button onClick={() => setCreateOpen(true)}>{tr("New Account")}</Button>
        }
      />
      <HubTabs />

      {/* Category chips, then New Category and the chosen custom category's menu */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 mb-2">
        <button
          type="button"
          aria-pressed={catFilter === ""}
          onClick={() => { setCatFilter(""); setPage(0); }}
          className={chipClass(catFilter === "")}
        >
          {tr("All")} ({summary.data?.total ?? paged.total ?? accts.length})
        </button>
        {(cats || [])
          .filter((c) => c.is_active)
          .map((c) => (
            <button
              type="button"
              key={c.treasury_category_id}
              aria-pressed={catFilter === c.treasury_category_id}
              onClick={() => { setCatFilter(c.treasury_category_id); setPage(0); }}
              className={chipClass(catFilter === c.treasury_category_id)}
            >
              {accountCategoryName(c.label)} ({countByCat[c.treasury_category_id] || 0})
            </button>
          ))}
        <div className="ml-auto flex items-center gap-2">
          {/* D8: a category the company added can be renamed or retired.
              Built-in ones are the product's and stay. */}
          {selectedCat && !selectedCat.is_system && can("edit") && (
            <MoreMenu label={tr("Category Actions")}>
              <DropdownItem onSelect={() => setEditCat(selectedCat)}>{tr("Edit Category")}</DropdownItem>
              <DropdownSeparator />
              <DropdownItem destructive onSelect={() => void deactivateCategory(selectedCat)}>
                {tr("Deactivate Category")}
              </DropdownItem>
            </MoreMenu>
          )}
          {can("create") && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setNewCatOpen(true)}
            >
              {tr("New Category")}
            </Button>
          )}
        </div>
      </div>

      {rowError && <ErrorState message={rowError} />}

      {paged.error ? (
        <ErrorState message={paged.error} />
      ) : (
        <SplitPane
          storageKey="master.treasury-accounts"
          label={tr("Treasury List Width")}
          defaultSize={320}
          min={260}
          max={480}
          activeKind={tr("Treasury account")}
          active={!!selected}
          recordKey={selId}
          onClose={close}
          sheetTitle={selected?.label}
        >
          <IndexPane>
            <Input
              type="search"
              aria-label={tr("Search treasury accounts")}
              placeholder={tr("Label, bank, IBAN or MoMo number")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <SortControl order={order} />
            <IndexList>
              {paged.loading ? (
                <LoadingRow label={tr("Loading accounts…")} />
              ) : accts.length === 0 ? (
                <div className="p-3">
                  {/* T-06: a filter that matched nothing offers to clear it;
                      an empty register offers to start it. */}
                  {filtering ? (
                    <EmptyState
                      title={tr("No accounts match")}
                      hint={debouncedQ ? tr("Try another search or category.") : tr("No accounts in this category yet.")}
                      action={
                        <Button
                          variant="outline"
                          onClick={() => {
                            setQ("");
                            setDebouncedQ("");
                            setCatFilter("");
                            setPage(0);
                          }}
                        >
                          {tr("Clear Filters")}
                        </Button>
                      }
                    />
                  ) : (
                    <EmptyState
                      title={tr("No treasury accounts yet")}
                      hint={can("create") ? tr("Add the company's first bank, cash or Mobile Money account.") : undefined}
                      action={
                        can("create") ? (
                          <Button onClick={() => setCreateOpen(true)}>{tr("New Account")}</Button>
                        ) : undefined
                      }
                    />
                  )}
                </div>
              ) : (
                accts.map((a) => {
                  const id = a.treasury_account_id;
                  const sel = id === selId;
                  return (
                    <IndexRow
                      key={id}
                      selected={sel}
                      onClick={() => openAccount(a)}
                      changedAt={a.changed_at}
                      className="flex-col gap-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate font-medium">
                          {cell(a.label)}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          {a.is_primary && <Pill tone="blue">{tr("Primary")}</Pill>}
                          {(a.docs_expiring ?? 0) > 0 && (
                            <span
                              title={tr("Documents expired or expiring within 60 days")}
                            >
                              <Pill tone="bad">
                                {tv("{{n}} to renew", { n: num(a.docs_expiring) })}
                              </Pill>
                            </span>
                          )}
                          {a.is_verified ? (
                            <Pill tone="ok">{tr("Verified")}</Pill>
                          ) : (
                            <Pill tone="warn">{tr("Unverified")}</Pill>
                          )}
                          {!a.category_label && (
                            <Pill tone={KIND_TONE[a.kind] || "mute"}>
                              {labelOf(ACCOUNT_KIND, a.kind, "account")}
                            </Pill>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="micro text-muted-foreground truncate">
                          {a.category_label ? <>{accountCategoryName(a.category_label)} · </> : null}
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
            </IndexList>
            <Pagination
              page={page}
              pageSize={pageSize}
              total={paged.total}
              onPageChange={setPage}
            />
          </IndexPane>
          {selected ? (
            <TreasuryDossier
              id={selected.treasury_account_id}
              onChanged={refreshAll}
            />
          ) : (
            <EmptyState
              title={tr("No account selected")}
              hint={tr("Pick an account from the list to see its 360.")}
            />
          )}
        </SplitPane>
      )}

      <AccountModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSaved={(created) => {
          refreshAll();
          openAccountId(created.treasury_account_id);
        }}
      />
      <NewCategoryModal
        open={newCatOpen || editCat !== null}
        editing={editCat}
        onClose={() => {
          setNewCatOpen(false);
          setEditCat(null);
        }}
        onCreated={() => loadCats()}
      />
      {confirmDialog}
    </section>
  );
}

// Re-export the dossier route wrapper for the deep-link path.
export { TreasuryDossierPage } from "./dossier";
