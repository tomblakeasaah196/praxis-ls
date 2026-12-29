/**
 * Library, Learning (owner, 29/12/2026; doc/DOCUMENT_LIBRARY.md §12): the
 * official texts everyone in the company reads. Included ones are the same for
 * every company; the company's own stand beside them, each marked. Sorted by
 * topic, found by name, region, edition or source, in either language.
 *
 * Everyone who can sign in reads and downloads. Whoever may upload to the
 * Library adds, replaces and removes the company's own, and sees its drafts.
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { reference as rules } from "@shared";
import { useRecordParam } from "@/app/layout/nav-trail-context";
import { pageShell } from "@/lib/layout";
import { tr, trc, tv } from "@/lib/i18n";
import { fold } from "@/lib/search-match";
import { useCan } from "@/lib/route-access";
import { isDesktopNow } from "@/lib/use-media-query";
import { errMsg, useResource } from "@/lib/use-resource";
import { editionName, nameOf, referenceApi, regionName, topicName, waits, type ReferenceDocument } from "@/lib/reference-api";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Chips } from "@/components/ui/chips";
import { IndexList, IndexPane } from "@/components/ui/index-pane";
import { IndexRow } from "@/components/ui/index-row";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Select } from "@/components/ui/select";
import { SplitPane } from "@/components/ui/split-pane";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { AddReferenceDialog, EditReferenceDialog } from "./editor";
import { fileIn, ReadText, ReferencePanel, ScopePill } from "./reader";

/** How often the list is asked for while a scan in it is read. */
const PREPARING_EVERY_MS = 20_000;
const filesOf = (d: ReferenceDocument) => (d.edition || d.draft)?.files ?? [];

type Whose = "all" | "included" | "own";

/** Everything a reader may type to find it, in both languages. */
function wordsOf(d: ReferenceDocument): string {
  const ed = d.edition || d.draft;
  return fold(
    [
      d.title_en, d.title_fr, ed?.label, ...(ed?.files ?? []).map((f) => f.source_name),
      ...(["en", "fr"] as const).flatMap((l) => [rules.topicName(d.topic, l), rules.regionName(d.region, l)]),
    ].filter(Boolean).join(" "),
  );
}

export function ReferencePage() {
  const canAdd = useCan("MOD-64")("create");
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [params, setParams] = useSearchParams();
  const shelf = useResource(() => referenceApi.list(), []);
  const documents = shelf.data?.documents;
  // While a scan is read, the time left and "ready" come by themselves.
  const preparingAny = Boolean(documents?.some((d) => filesOf(d).some((f) => f.scan?.state === "reading")));
  const { reload } = shelf;
  React.useEffect(() => {
    if (!preparingAny) return;
    const t = setInterval(reload, PREPARING_EVERY_MS);
    return () => clearInterval(t);
  }, [preparingAny, reload]);

  const [q, setQ] = React.useState("");
  const [topic, setTopic] = React.useState("");
  const [region, setRegion] = React.useState("");
  const [whose, setWhose] = React.useState<Whose>("all");
  const [adding, setAdding] = React.useState(false);
  const [editing, setEditing] = React.useState<ReferenceDocument | null>(null);

  const { id: focusId, open, openId, close } = useRecordParam(documents, (d) => d.document_id);
  // On a desktop the first document opens with the list; that is not a step to go back from.
  const [firstId, setFirstId] = React.useState<string | null>(null);

  const shown = React.useMemo(() => {
    const words = fold(q).split(/\s+/).filter(Boolean);
    return (documents ?? []).filter((d) => {
      if ((topic && d.topic !== topic) || (region && d.region !== region) || (whose !== "all" && d.scope !== whose)) return false;
      const all = words.length ? wordsOf(d) : "";
      return words.every((w) => all.includes(w));
    });
  }, [documents, q, topic, region, whose]);
  const groups = rules.TOPICS.map((t) => ({
    key: t.key,
    rows: shown.filter((d) => d.topic === t.key).sort((a, b) => nameOf(a).localeCompare(nameOf(b))),
  })).filter((g) => g.rows.length > 0);

  const selId = focusId ?? firstId;
  const selected = documents?.find((d) => d.document_id === selId) ?? null;
  const top = groups[0]?.rows[0]?.document_id ?? null;
  React.useEffect(() => {
    if (!focusId && top && isDesktopNow()) setFirstId((cur) => cur ?? top);
  }, [focusId, top]);

  // The text being read is in the address too: Back leaves it, and a link opens one exact page.
  const text = useRecordParam(documents?.flatMap((d) => [d.edition, ...d.earlier, d.draft].flatMap((e) => e?.files ?? [])), (f) => f.file_id, { param: "read" });
  const reading = text.id ? documents?.find((d) => fileIn(d, text.id as string)) : null;
  const [linked, setLinked] = React.useState<{ file: string; page: number; words: string | null } | null>(null);
  const page = params.get("page");
  const find = params.get("find");
  React.useEffect(() => {
    // Taken out of the address once used: a reload comes back to where the reader stopped.
    if (page === null || !documents) return;
    setLinked(text.id && Number(page) >= 1 ? { file: text.id, page: Number(page), words: find } : null);
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      p.delete("page");
      p.delete("find");
      return p;
    }, { replace: true });
  }, [page, find, documents, text.id, setParams]);

  // Move to Learning (the Library's Documents) lands here with its new draft open.
  const wantsEdit = params.get("edit") === "1";
  React.useEffect(() => {
    if (!wantsEdit || !documents) return;
    if (canAdd && selected?.scope === "own") setEditing(selected);
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      p.delete("edit");
      return p;
    }, { replace: true });
  }, [wantsEdit, documents, selected, canAdd, setParams]);

  const narrowed = Boolean(q.trim() || topic || region || whose !== "all");
  const clear = () => {
    setQ("");
    setTopic("");
    setRegion("");
    setWhose("all");
  };
  const topics = rules.TOPICS.filter((t) => documents?.some((d) => d.topic === t.key));
  const regions = [...new Set((documents ?? []).map((d) => d.region))].map((code) => ({ value: code, label: regionName(code) })).sort((a, b) => a.label.localeCompare(b.label));

  /** Do one thing to a document, then read the shelf again. */
  const act = async (work: () => Promise<unknown>, done?: () => void) => {
    try {
      await work();
      done?.();
      shelf.reload();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  const restore = (d: ReferenceDocument) => act(() => referenceApi.restore(d.document_id), () => toast.success(tv("{{name}} is back in Learning.", { name: nameOf(d) })));
  const remove = (d: ReferenceDocument) =>
    act(() => referenceApi.remove(d.document_id), () => {
      setFirstId(null);
      if (focusId) close();
      toast.info(tv("{{name}} is in the Trash for 30 days.", { name: nameOf(d) }), { open: { label: tr("Undo"), onOpen: () => void restore(d) }, duration: 8000 });
    });
  const unpublish = async (d: ReferenceDocument) => {
    const ok = await confirm({
      title: tr("Unpublish this document?"),
      body: (
        <div className="space-y-2">
          <p>{nameOf(d)}</p>
          <p>{tr("Nobody reads it from this moment. It stays here as a draft, and you can publish it again.")}</p>
        </div>
      ),
      confirmLabel: tr("Unpublish"),
    });
    if (ok) await act(() => referenceApi.unpublish(d.document_id));
  };
  const dropDraft = async (d: ReferenceDocument) => {
    const draft = d.draft;
    if (!draft) return;
    const ok = await confirm({
      title: tr("Delete this new edition?"),
      body: (
        <div className="space-y-2">
          <p>{nameOf(d)}</p>
          <p>{tr("Its files are deleted. Everyone keeps reading the edition that is published.")}</p>
        </div>
      ),
      confirmLabel: tr("Delete New Edition"),
      destructive: true,
    });
    if (ok) await act(() => referenceApi.dropDraft(draft.edition_id));
  };

  const actionsFor = (d: ReferenceDocument) =>
    canAdd && d.scope === "own" ? (
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => setEditing(d)}>
          {d.edition && d.draft ? tr("Continue New Edition") : tr("Edit")}
        </Button>
        {d.edition && !d.draft && (
          <>
            <Button size="sm" variant="outline" onClick={() => void act(async () => setEditing(await referenceApi.newEdition(d.document_id)))}>
              {tr("New Edition")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void unpublish(d)}>{tr("Unpublish")}</Button>
          </>
        )}
        {d.edition && d.draft && (
          <Button size="sm" variant="ghost" onClick={() => void dropDraft(d)}>{tr("Delete New Edition")}</Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => void remove(d)}>{tr("Remove")}</Button>
      </div>
    ) : null;

  const addButton = canAdd ? <Button onClick={() => setAdding(true)}>{tr("Add a Document")}</Button> : undefined;

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Library" to="/library" />}
        title={tr("Learning")}
        description={tr("Official texts everyone in the company can read: laws, regulations and rules, each with its edition and where it comes from.")}
        action={addButton}
      />
      <HubTabs />

      <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Chips
          label={tr("Topic")}
          value={topic}
          options={[{ value: "", label: tr("All Topics") }, ...topics.map((t) => ({ value: t.key, label: topicName(t.key) }))]}
          onChange={setTopic}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={region}
            onValueChange={setRegion}
            aria-label={tr("Region")}
            className="min-w-36 flex-1 lg:w-44 lg:flex-none"
            options={[{ value: "", label: tr("All Regions") }, ...regions]}
          />
          <Select
            value={whose}
            onValueChange={(v) => setWhose(v as Whose)}
            aria-label={tr("Added By")}
            className="min-w-36 flex-1 lg:w-44 lg:flex-none"
            options={[
              { value: "all", label: tr("All Documents") },
              { value: "included", label: trc("Included", "reference") },
              { value: "own", label: tr("Added by Us") },
            ]}
          />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tr("Search name, region or source")}
            aria-label={tr("Search name, region or source")}
            className="w-full lg:w-64"
          />
        </div>
      </div>

      {shelf.data?.incomplete && (
        <Callout tone="warn" className="mb-3" action={<Button size="sm" variant="outline" onClick={shelf.reload}>{tr("Try Again")}</Button>}>
          {tr("The included documents cannot be read just now. The ones your company added are here.")}
        </Callout>
      )}
      {documents && ((focusId && !selected) || (text.id && !reading)) && (
        <Callout tone="warn" className="mb-3">{tr("That document is no longer in Learning.")}</Callout>
      )}

      {shelf.error ? (
        <ErrorState message={shelf.error} />
      ) : (
        <SplitPane
          storageKey="library.reference"
          label={tr("Document list width")}
          defaultSize={380}
          min={260}
          max={560}
          activeKind={tr("Document")}
          active={!!selected}
          recordKey={selected?.document_id}
          onClose={() => {
            setFirstId(null);
            close();
          }}
          selectionInUrl
          sheetTitle={selected ? nameOf(selected) : null}
        >
          <IndexPane>
            <IndexList>
              {!documents ? (
                <LoadingRow label={tr("Loading…")} />
              ) : groups.length === 0 ? (
                <EmptyState
                  title={narrowed ? tr("No documents match") : tr("Nothing in Learning yet")}
                  action={narrowed ? <Button variant="outline" onClick={clear}>{tr("Clear Filters")}</Button> : addButton}
                />
              ) : (
                groups.map((g) => (
                  <div key={g.key} role="group" aria-label={topicName(g.key)}>
                    <p aria-hidden className="micro px-4 pb-1 pt-3 text-muted-foreground">{topicName(g.key)}</p>
                    {g.rows.map((d) => (
                      <IndexRow key={d.document_id} selected={d.document_id === selected?.document_id} onClick={() => open(d)} className="flex-col items-start gap-1">
                        <span className="font-medium leading-snug">{nameOf(d)}</span>
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                          <span>{[regionName(d.region), editionName(d.edition || d.draft)].filter(Boolean).join(" · ")}</span>
                          <ScopePill scope={d.scope} />
                          {filesOf(d).some((f) => f.words_state === "scan" && f.scan?.state === "reading") && <Pill><span>{tr("Search Being Prepared")}</span></Pill>}
                          {canAdd && waits(d) && <Pill tone="warn"><span>{d.edition ? tr("Not Published Yet") : tr("Draft")}</span></Pill>}
                        </span>
                      </IndexRow>
                    ))}
                  </div>
                ))
              )}
            </IndexList>
          </IndexPane>
          {selected ? <ReferencePanel key={selected.document_id} doc={selected} onRead={text.openId} actions={actionsFor(selected)} /> : <EmptyState title={tr("No document open")} />}
        </SplitPane>
      )}

      {reading && text.id && page === null && (
        <ReadText
          doc={reading}
          fileId={text.id}
          page={linked?.file === text.id ? linked.page : null}
          words={linked?.file === text.id ? linked.words : null}
          onFile={(id) => text.preselect(fileIn(reading, id)!.file)}
          onClose={() => {
            setLinked(null);
            text.close();
          }}
        />
      )}
      {adding && (
        <AddReferenceDialog
          onClose={() => setAdding(false)}
          onAdded={(d) => {
            setAdding(false);
            shelf.reload();
            openId(d.document_id);
            setEditing(d);
          }}
        />
      )}
      {editing && (
        <EditReferenceDialog
          key={editing.document_id}
          first={editing}
          onClose={() => {
            setEditing(null);
            shelf.reload();
          }}
          onPublished={() => {
            setEditing(null);
            shelf.reload();
          }}
        />
      )}
      {confirmDialog}
    </section>
  );
}

export default ReferencePage;
