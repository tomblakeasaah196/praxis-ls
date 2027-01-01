/** Sales & CRM — governed staff workflow for public success stories. */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { pageShell } from "@/lib/layout";
import { tenant, tenantWithProgress } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { FileDrop, fileDropProps } from "@/components/ui/file-drop";
import { UploadProgress } from "@/components/ui/upload-progress";
import { useUpload } from "@/lib/use-upload";
import { fileToDataUrl } from "@/lib/image-compress";
import { PageHeader } from "@/components/data-list";
import { SortControl, UpdatedOn } from "@/components/list-order";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Pagination } from "@/components/ui/pagination";
import { SkeletonTable } from "@/components/ui/skeleton";
import { useRegister } from "@/lib/use-register";
import { errMsg, useRefresh, type Row } from "@/lib/use-resource";
import { useSeedOnOpen } from "@/lib/use-seed-on-open";
import { cell, dateFmt } from "@/lib/format";
import { Pill, type Tone } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { MoreMenu } from "@/components/ui/more-menu";
import { SearchField } from "@/components/ui/search-field";
import { StateTiles } from "@/components/state-tiles";
import { StepDialog } from "@/components/step-dialog";
import { useListFilters } from "@/lib/use-list-filters";
import { RecordDetails } from "@/components/record-details";
import { ClientSelect } from "@/components/record-select";
import { useCan } from "@/lib/route-access";
import { pickedOf, type Picked } from "@/lib/picked";

const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp";
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;

type Kpi = { label: string; value: string };
type Dossier = {
  dossier_id: string;
  ref?: string | null;
  client_name?: string | null;
  status?: string | null;
  pol?: string | null;
  pod?: string | null;
  service_category?: string | null;
};
type EligiblePage = { rows: Dossier[]; total: number; limit: number; offset: number };
type Generation = {
  manual_required: boolean;
  draft?: {
    headline: string;
    executive_summary: string;
    operations_execution: string;
    kpis: Kpi[];
  };
  sandbox?: boolean;
};

type StoryFormRow = Row & { dossiers?: Dossier[]; kpis?: Kpi[] };

function storyStatus(row: Row): string {
  if (row.is_published) return "PUBLISHED";
  if (row.signed_off_by) return "SIGNED_OFF";
  return "DRAFT";
}

function imageProblem(file: File): string | null {
  if (!file.size) return "That image is empty.";
  if (file.size > IMAGE_MAX_BYTES) return "Images must be no larger than 10 MB.";
  // A browser reports an EMPTY type for a file whose extension the operating
  // system has no registry entry for, and `.webp` is the one that still hits
  // that on Windows — so treating "" as "not an image" refused genuine WebP
  // files with a message telling the person to pick a WebP. The vault sniffs the
  // magic bytes and is the authority (`document_vault.service.sniffContentType`);
  // only an outright mismatch is worth refusing here. Same rule as
  // `vault-file.scanFileProblem`.
  if (file.type && !IMAGE_ACCEPT.split(",").includes(file.type.toLowerCase())) {
    return "Choose a PNG, JPEG or WebP image.";
  }
  return null;
}

export function StoryForm({
  open,
  editing,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: StoryFormRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  // A new story is POST /success-stories, MOD-26 `create`; changing one (its
  // fields and its media) is `edit`.
  const can = useCan("MOD-26");
  // A published story is changed only once it is off the website (the server
  // says the same), and a reader without `edit` opens it to read it.
  const published = Boolean(editing?.is_published);
  const readOnly = Boolean(editing) && (published || !can("edit"));
  const [title, setTitle] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [client, setClient] = React.useState<Picked>(null);
  const [headline, setHeadline] = React.useState("");
  const [serviceCategory, setServiceCategory] = React.useState("");
  const [summary, setSummary] = React.useState("");
  const [execution, setExecution] = React.useState("");
  const [kpis, setKpis] = React.useState<Kpi[]>([]);
  const [selected, setSelected] = React.useState<string[]>([]);
  const [roughNotes, setRoughNotes] = React.useState("");
  /**
   * Deferred (`autoStart: false`): media binds to a story that does not exist
   * until Save, so `send` reads the id from a ref set at that moment. The
   * preview and the compression still happen the instant a file is picked.
   *
   * `profile: "photo"` for the cover and the gallery — these are the pictures
   * on a published case study. The client logo is `brand`: it is someone
   * else's mark, and returning it in a slightly different colour is worse here
   * than anywhere, because it is printed next to their name.
   */
  const storyIdRef = React.useRef<string | null>(null);
  const mediaUpload = (role: "COVER" | "CLIENT_LOGO" | "GALLERY") =>
    ({
      profile: role === "CLIENT_LOGO" ? ("brand" as const) : ("photo" as const),
      autoStart: false,
      send: async (file: File, ctx: { onProgress: (p: number) => void }) =>
        tenantWithProgress(
          `/success-stories/${storyIdRef.current}/media`,
          {
            role,
            data_url: await fileToDataUrl(file),
            original_name: file.name,
          },
          ctx.onProgress,
        ),
    });

  const coverUpload = useUpload(mediaUpload("COVER"));
  const logoUpload = useUpload(mediaUpload("CLIENT_LOGO"));
  const galleryUpload = useUpload({ ...mediaUpload("GALLERY"), multiple: true });

  // The reset callbacks are stable (useCallback in the engine); the uploader
  // OBJECTS are new every render, so depending on those would re-run the reset
  // effect on every keystroke in this form.
  const { reset: resetCover } = coverUpload;
  const { reset: resetLogo } = logoUpload;
  const { reset: resetGallery } = galleryUpload;
  const [mediaError, setMediaError] = React.useState<string | null>(null);

  const [query, setQuery] = React.useState("");
  const [offset, setOffset] = React.useState(0);
  const [eligible, setEligible] = React.useState<EligiblePage | null>(null);
  const [pickerError, setPickerError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [generating, setGenerating] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  useSeedOnOpen(open, editing?.success_story_id as string | undefined, () => {
    setTitle(String(editing?.title ?? ""));
    setSlug(String(editing?.slug ?? ""));
    setClient(pickedOf(editing?.client_id as string | null, editing?.client_name as string | null));
    setHeadline(String(editing?.headline ?? ""));
    setServiceCategory(String(editing?.service_category ?? ""));
    setSummary(String(editing?.executive_summary ?? editing?.summary ?? ""));
    setExecution(String(editing?.operations_execution ?? editing?.body ?? ""));
    setKpis(Array.isArray(editing?.kpis) ? editing.kpis : []);
    setSelected((editing?.dossiers ?? []).map((dossier) => dossier.dossier_id));
    setRoughNotes("");
    resetCover();
    resetLogo();
    resetGallery();
    setMediaError(null);
    setQuery("");
    setOffset(0);
    setError(null);
    setNotice(null);
  });

  React.useEffect(() => {
    if (!open || readOnly) return;
    let live = true;
    setPickerError(null);
    tenant<EligiblePage>(
      `/success-stories/eligible-dossiers?limit=25&offset=${offset}&q=${encodeURIComponent(query)}`,
    ).then((data) => {
      if (live) setEligible(data);
    }).catch((caught: unknown) => {
      if (live) setPickerError(errMsg(caught));
    });
    return () => { live = false; };
  }, [open, readOnly, query, offset]);

  function toggleDossier(id: string) {
    setSelected((current) => current.includes(id)
      ? current.filter((value) => value !== id)
      : [...current, id]);
  }

  function chooseImage(
    file: File | null,
    uploader: { pick: (files: File[]) => void; reset: () => void },
  ) {
    setMediaError(null);
    if (!file) return uploader.reset();
    const problem = imageProblem(file);
    if (problem) {
      setMediaError(problem);
      return uploader.reset();
    }
    return uploader.pick([file]);
  }

  async function generate() {
    if (!selected.length) {
      setError("Select at least one eligible operations file before generating.");
      return;
    }
    setGenerating(true);
    setError(null);
    setNotice(null);
    try {
      const generated = await tenant<Generation>("/success-stories/generate", {
        method: "POST",
        body: { dossier_ids: selected, rough_notes: roughNotes.trim() || undefined },
      });
      if (generated.manual_required || !generated.draft) {
        setNotice(generated.sandbox
          ? "AI drafting is disabled in sandbox. The selected files and notes are ready for manual drafting."
          : "The model did not return a safe structured draft. Continue manually; nothing was saved.");
        return;
      }
      setHeadline(generated.draft.headline);
      setSummary(generated.draft.executive_summary);
      setExecution(generated.draft.operations_execution);
      setKpis(generated.draft.kpis);
      setNotice("Generated draft loaded. Review every statement and KPI before saving.");
    } catch (caught) {
      setError(errMsg(caught));
    } finally {
      setGenerating(false);
    }
  }

  async function submit() {
    setError(null);
    if (!selected.length) {
      setError("Select at least one eligible operations file.");
      return;
    }
    if (mediaError) {
      setError(mediaError);
      return;
    }
    const cleanedKpis = kpis
      .map((item) => ({ label: item.label.trim(), value: item.value.trim() }))
      .filter((item) => item.label || item.value);
    if (cleanedKpis.some((item) => !item.label || !item.value)) {
      setError("Every KPI needs both a label and a value.");
      return;
    }
    setBusy(true);
    try {
      const request = {
        title: title.trim(),
        slug: slug.trim() || undefined,
        client_id: client?.id ?? null,
        headline: headline.trim() || null,
        executive_summary: summary.trim() || null,
        operations_execution: execution.trim() || null,
        service_category: serviceCategory.trim() || null,
        dossier_ids: selected,
        kpis: cleanedKpis,
      };
      const story = editing
        ? await tenant<StoryFormRow>(`/success-stories/${String(editing.success_story_id)}`, {
            method: "PATCH",
            body: request,
          })
        : await tenant<StoryFormRow>("/success-stories", { method: "POST", body: request });
      storyIdRef.current = String(story.success_story_id);
      // Sequential by slot: each upload binds and audits one vault object, and
      // the engine reports a percentage for each as it goes.
      const outcomes = [];
      for (const uploader of [coverUpload, logoUpload, galleryUpload]) {
        outcomes.push(await uploader.start());
      }
      if (outcomes.some((o) => !o.ok)) {
        // The story IS saved — saying otherwise would have them write it twice.
        setError(
          "The story was saved, but an image did not upload. Reopen it and add the image again.",
        );
        onSaved();
        return;
      }
      onSaved();
      onClose();
    } catch (caught) {
      setError(errMsg(caught));
      onSaved();
    } finally {
      setBusy(false);
    }
  }

  async function removeMedia(documentId: string) {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      await tenant(`/success-stories/${String(editing.success_story_id)}/media/${documentId}`, {
        method: "DELETE",
      });
      setNotice("Media removed. Reopen this story to refresh the media references.");
      onSaved();
    } catch (caught) {
      setError(errMsg(caught));
    } finally {
      setBusy(false);
    }
  }

  const pageStart = eligible ? eligible.offset + 1 : 0;
  const pageEnd = eligible ? Math.min(eligible.offset + eligible.rows.length, eligible.total) : 0;
  const priorMedia = [
    editing?.cover_vault_id ? { role: "Cover", id: String(editing.cover_vault_id) } : null,
    editing?.client_logo_vault_id ? { role: "Client logo", id: String(editing.client_logo_vault_id) } : null,
    ...(Array.isArray(editing?.gallery_vault_ids)
      ? editing.gallery_vault_ids.map((id) => ({ role: "Gallery", id: String(id) }))
      : []),
  ].filter((item): item is { role: string; id: string } => Boolean(item));

  if (!editing && !can("create")) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={readOnly ? tr("Success Story") : editing ? tr("Edit Success Story") : tr("New Success Story")}
      description={readOnly ? undefined : tr("Choose the finished files, write the story or have it drafted, add its pictures, then save it for sign-off.")}
      size="xl"
    >
      {readOnly && published && can("edit") ? <Callout className="mb-4">{tr("It is on the website, so it cannot be changed. Unpublish it first.")}</Callout> : null}
      <fieldset disabled={readOnly} className="min-w-0 space-y-5">
        {readOnly ? (
          <section className="space-y-1 rounded-lg border p-4 text-sm">
            <h3 className="font-semibold">{tr("Operations Files")}</h3>
            {(editing?.dossiers ?? []).map((dossier) => (
              <p key={dossier.dossier_id}>{[dossier.ref, dossier.client_name].filter(Boolean).join(" · ")}</p>
            ))}
          </section>
        ) : (
        <>
        <section className="space-y-3 rounded-lg border p-4">
          <div>
            <h3 className="font-semibold">1. Operations files</h3>
            <p className="text-xs text-muted-foreground">Only completed, financially pending and closed files are eligible.</p>
          </div>
          <div className="flex gap-2">
            <Input
              value={query}
              onChange={(event) => { setQuery(event.target.value); setOffset(0); }}
              placeholder="Search reference, client, route or service"
              aria-label="Search eligible operations files"
            />
          </div>
          {pickerError && <ErrorState message={pickerError} />}
          {!eligible ? (
            <p className="text-sm text-muted-foreground">Loading eligible files…</p>
          ) : eligible.rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No eligible files match this search.</p>
          ) : (
            <div className="max-h-56 space-y-2 overflow-y-auto">
              {eligible.rows.map((dossier) => (
                <label key={dossier.dossier_id} className="flex cursor-pointer gap-3 rounded-md border p-3 text-sm">
                  <input
                    type="checkbox"
                    checked={selected.includes(dossier.dossier_id)}
                    onChange={() => toggleDossier(dossier.dossier_id)}
                  />
                  <span>
                    <strong>{dossier.ref || dossier.dossier_id}</strong>
                    <span className="ml-2 text-muted-foreground">
                      {[dossier.client_name, dossier.service_category, dossier.pol && dossier.pod ? `${dossier.pol} → ${dossier.pod}` : null]
                        .filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          )}
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{selected.length} selected · {eligible?.total ?? 0} eligible</span>
            <span className="flex items-center gap-2">
              <Button size="sm" variant="outline" disabled={!eligible || offset === 0} onClick={() => setOffset(Math.max(0, offset - 25))}>{tr("Previous")}</Button>
              <span>{tv("{{from}} to {{to}}", { from: pageStart, to: pageEnd })}</span>
              <Button size="sm" variant="outline" disabled={!eligible || pageEnd >= eligible.total} onClick={() => setOffset(offset + 25)}>{tr("Next")}</Button>
            </span>
          </div>
        </section>

        <section className="space-y-3 rounded-lg border p-4">
          <h3 className="font-semibold">2. Governed drafting</h3>
          <Field label="Rough Notes" hint="Optional context. Do not include costs, margin or confidential data.">
            <Textarea value={roughNotes} onChange={(event) => setRoughNotes(event.target.value)} rows={3} />
          </Field>
          <Button variant="outline" onClick={generate} loading={generating} disabled={!selected.length || generating}>
            Generate structured draft
          </Button>
          {notice && <p className="text-sm text-muted-foreground" role="status">{notice}</p>}
        </section>
        </>
        )}

        <section className="grid gap-4 rounded-lg border p-4 md:grid-cols-2">
          {readOnly ? null : <h3 className="md:col-span-2 font-semibold">3. Review and structure</h3>}
          <Field label={tr("Title")} required><Input value={title} onChange={(event) => setTitle(event.target.value)} /></Field>
          <Field label="Public Slug"><Input value={slug} onChange={(event) => setSlug(event.target.value.toLowerCase())} placeholder="generated-from-title-if-empty" /></Field>
          <Field label={tr("Client")} hint="Name and logo appear publicly only with NAMED consent.">
            <ClientSelect value={client} onChange={setClient} placeholder={tr("No named client")} clearable />
          </Field>
          <Field label={tr("Service Category")}><Input value={serviceCategory} onChange={(event) => setServiceCategory(event.target.value)} /></Field>
          <Field label="Headline"><Input value={headline} onChange={(event) => setHeadline(event.target.value)} /></Field>
          <div />
          <div className="md:col-span-2"><Field label="Executive summary"><Textarea value={summary} onChange={(event) => setSummary(event.target.value)} rows={4} /></Field></div>
          <div className="md:col-span-2"><Field label="Operations execution"><Textarea value={execution} onChange={(event) => setExecution(event.target.value)} rows={7} /></Field></div>
          <div className="space-y-2 md:col-span-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">KPIs</span>
              {readOnly ? null : <Button size="sm" variant="outline" disabled={kpis.length >= 4} onClick={() => setKpis([...kpis, { label: "", value: "" }])}>Add KPI</Button>}
            </div>
            {kpis.length === 0 && !readOnly && <p className="text-xs text-muted-foreground">Add up to four verified KPI label/value pairs.</p>}
            {kpis.map((kpi, index) => (
              <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-2">
                <Input aria-label={`KPI ${index + 1} label`} value={kpi.label} placeholder={tr("Label")} onChange={(event) => setKpis(kpis.map((item, i) => i === index ? { ...item, label: event.target.value } : item))} />
                <Input aria-label={`KPI ${index + 1} value`} value={kpi.value} placeholder={tr("Value")} onChange={(event) => setKpis(kpis.map((item, i) => i === index ? { ...item, value: event.target.value } : item))} />
                {readOnly ? null : <Button size="sm" variant="ghost" onClick={() => setKpis(kpis.filter((_, i) => i !== index))}>{tr("Remove")}</Button>}
              </div>
            ))}
          </div>
        </section>

        {readOnly ? null : (
        <section className="space-y-4 rounded-lg border p-4">
          <div>
            <h3 className="font-semibold">4. Public images</h3>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <FileDrop
              {...fileDropProps(coverUpload.items[0])}
              onPick={(file) => chooseImage(file, coverUpload)}
              accept={IMAGE_ACCEPT}
              label="Cover image"
              hint="PNG, JPEG or WebP · 10 MB maximum"
            />
            <FileDrop
              {...fileDropProps(logoUpload.items[0])}
              onPick={(file) => chooseImage(file, logoUpload)}
              accept={IMAGE_ACCEPT}
              label="Client logo"
              hint="Shown only when client consent is NAMED"
            />
          </div>
          <FileDrop
            {...fileDropProps(null)}
            onPick={(file) => {
              if (!file) return;
              const problem = imageProblem(file);
              if (problem) return setMediaError(problem);
              setMediaError(null);
              void galleryUpload.pick([file]);
            }}
            accept={IMAGE_ACCEPT}
            label="Add gallery images"
            hint="Choose repeatedly to queue more than one image"
          />
          {galleryUpload.items.length > 0 && (
            <ul className="space-y-1 text-sm">
              {galleryUpload.items.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded border px-3 py-2"
                >
                  <span className="min-w-0 flex-1 truncate">
                    {item.file.name}
                  </span>
                  {/* Each queued image reports its own percentage while the
                      story is saving — one bar for the batch would say nothing
                      about which of five images is still going up. */}
                  {item.state !== "idle" && (
                    <UploadProgress
                      className="w-32 shrink-0"
                      state={item.state}
                      percent={item.percent}
                      error={item.error}
                    />
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => galleryUpload.remove(item.id)}
                  >
                    {tr("Remove")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {priorMedia.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-medium">Existing governed media</p>
              {priorMedia.map((media) => (
                <div key={media.id} className="flex items-center justify-between text-xs">
                  <span>{media.role} · {media.id}</span>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => removeMedia(media.id)}>{tr("Remove")}</Button>
                </div>
              ))}
            </div>
          )}
          {mediaError && <p className="text-xs text-destructive">{mediaError}</p>}
        </section>
        )}
      </fieldset>
      <div className="mt-5 space-y-5">
        <RecordDetails kind="success_story" id={editing?.success_story_id as string | undefined} readWith={editing} />

        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>{readOnly ? tr("Close") : tr("Cancel")}</Button>
          {readOnly ? null : (
            <Button onClick={submit} loading={busy} disabled={!title.trim() || !selected.length || busy}>
              {editing ? tr("Save Changes") : tr("Create Draft")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

type Step = "sign-off" | "publish" | "unpublish";
/** What a step does, asked before it is taken. Each is a decision: MOD-26 `approve`. */
const STEPS: Record<Step, { title: string; body: string; confirm: string }> = {
  "sign-off": { title: "Sign Off This Story?", body: "You say that what it tells is true and may be read by anybody. It can then be published.", confirm: "Sign Off" },
  publish: { title: "Publish This Story?", body: "Anybody can read it on the company's website from now on.", confirm: "Publish" },
  unpublish: { title: "Take This Story off the Website?", body: "Nobody can read it there any more. It can then be changed, signed off and published again.", confirm: "Unpublish" },
};

/** Where a story stands, and the one step that comes next on its card. */
const STATE: Record<string, { tone: Tone; word: () => string; next?: Step }> = {
  DRAFT: { tone: "mute", word: () => trc("Draft", "story"), next: "sign-off" },
  SIGNED_OFF: { tone: "warn", word: () => trc("Signed Off", "story"), next: "publish" },
  PUBLISHED: { tone: "ok", word: () => trc("Published", "story") },
};

export function SuccessStoriesPage() {
  const can = useCan("MOD-26");
  const refresh = useRefresh();
  const find = useListFilters(["status"]);
  const stories = useRegister<Row>("/success-stories", find.asked, {
    opensBy: "-date",
    also: [{ by: "date", label: tr("Date") }],
    bringForward: false,
    pageInAddress: true,
    pageSize: 24,
  });
  const { rows, error } = stories;
  const [formOpen, setFormOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<StoryFormRow | null>(null);
  const [taking, setTaking] = React.useState<{ step: Step; id: string } | null>(null);
  const [opening, setOpening] = React.useState<string | null>(null);
  const [openError, setOpenError] = React.useState<string | null>(null);

  async function open(id: string) {
    setOpening(id);
    setOpenError(null);
    try {
      setEditing(await tenant<StoryFormRow>(`/success-stories/${id}`));
      setFormOpen(true);
    } catch (caught) {
      setOpenError(errMsg(caught));
    } finally {
      setOpening(null);
    }
  }

  const fresh = can("create") ? (
    <Button
      onClick={() => {
        setEditing(null);
        setFormOpen(true);
      }}
    >
      {tr("New Story")}
    </Button>
  ) : null;

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Sales & CRM" to="/sales" />}
        title={tr("Success Stories")}
        description={tr("Written from finished operations files, signed off, then published on the website.")}
        action={fresh}
      />
      <HubTabs />
      <StateTiles
        value={find.asked.status}
        onPick={(status) => find.set("status", status)}
        tiles={[
          { value: "", label: tr("All Stories"), count: stories.figure("all") },
          { value: "DRAFT", label: tr("Drafts"), count: stories.figure("draft") },
          { value: "SIGNED_OFF", label: trc("Signed Off", "stories"), count: stories.figure("signed_off") },
          { value: "PUBLISHED", label: trc("Published", "stories"), count: stories.figure("published") },
        ]}
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <SearchField {...find.search} label={tr("Search success stories")} placeholder={tr("Search by title, client or service…")} className="w-full sm:max-w-sm" />
        {stories.total > 1 && <SortControl order={stories.order} className="justify-end" />}
      </div>
      {openError && <div className="mb-3"><ErrorState message={openError} /></div>}
      {error ? <ErrorState message={error} /> : rows === null ? <SkeletonTable /> : rows.length === 0 ? (
        find.narrowed ? (
          <EmptyState title={tr("No Matching Stories")} action={<Button variant="outline" onClick={find.clear}>{tr("Clear Filters")}</Button>} />
        ) : (
          <EmptyState title={tr("No success stories yet")} hint={tr("Write the first one from a finished operations file.")} action={fresh ?? undefined} />
        )
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {rows.map((row) => {
              const id = String(row.success_story_id);
              const status = storyStatus(row);
              const { tone, word, next } = STATE[status];
              return (
                <div key={id} className="lux-card relative flex flex-col p-4 focus-within:ring-2 focus-within:ring-ring">
                  <div className="flex items-start justify-between gap-2">
                    {/* Its `after` covers the card: pressing it anywhere opens the story. */}
                    <button
                      type="button"
                      aria-busy={opening === id}
                      onClick={() => void open(id)}
                      className="text-left text-sm font-semibold text-foreground after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
                    >
                      {cell(row.title)}
                    </button>
                    <Pill tone={tone}>{word()}</Pill>
                  </div>
                  {row.summary ? <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{cell(row.summary)}</p> : null}
                  <p className="mt-1 text-xs text-muted-foreground">
                    {row.is_published ? tv("Published {{date}}", { date: dateFmt(row.published_at) }) : tv("Created {{date}}", { date: dateFmt(row.created_at) })}
                  </p>
                  <UpdatedOn at={row.changed_at} />
                  {can("approve") && (
                    // Above the button that covers the card.
                    <div className="relative mt-3 flex flex-wrap items-center gap-2 self-start">
                      {next ? (
                        <Button size="sm" variant={next === "publish" ? "default" : "outline"} onClick={() => setTaking({ step: next, id })}>
                          {tr(STEPS[next].confirm)}
                        </Button>
                      ) : (
                        <MoreMenu label={tr("Success story actions")} align="start">
                          <DropdownItem destructive onSelect={() => setTaking({ step: "unpublish", id })}>{tr("Unpublish")}</DropdownItem>
                        </MoreMenu>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <Pagination {...stories.pagination} />
        </>
      )}
      <StoryForm open={formOpen} editing={editing} onClose={() => setFormOpen(false)} onSaved={refresh} />
      {taking ? (
        <StepDialog
          title={tr(STEPS[taking.step].title)}
          body={tr(STEPS[taking.step].body)}
          confirmLabel={tr(STEPS[taking.step].confirm)}
          destructive={taking.step === "unpublish"}
          act={() => tenant(`/success-stories/${taking.id}/${taking.step}`, { method: "POST", body: {} })}
          onDone={refresh}
          onClose={() => setTaking(null)}
        />
      ) : null}
    </section>
  );
}
