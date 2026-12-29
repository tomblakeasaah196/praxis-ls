/**
 * My Signature (14800): your signature, your name stamp, the company seals you
 * have been given, and every signature you have made.
 *
 * Self-service, from the account menu, beside My HR and My Security. Only you
 * set or change your marks, each change needs a fresh proof (passkey, password
 * or an emailed code), and every change is emailed to you. Holders of the
 * signature settings permission also see Company Seals: one seal per company,
 * and who may apply it, and Seal Rules: which documents must carry the seal
 * and which ticks start ticked (moved here from the Document Signatures
 * settings page, which went with Certified Signing in SET-02, 10/12/2026).
 *
 * "That Wasn't Me" is on each row of the history: it revokes the signature at
 * once, signs you out everywhere and makes you set a new password.
 */
import * as React from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { pageShell } from "@/lib/layout";
import { tr, trc, tv } from "@/lib/i18n";
import { deviceInWords } from "@/features/security/device-words";
import { errMsg as message } from "@/lib/use-resource";
import i18n from "@/lib/i18n";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { SettingsCard } from "@/components/settings/controls";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { FilePicker } from "@/components/ui/image-upload";
import { UploadProgress } from "@/components/ui/upload-progress";
import { EmptyState, LoadingRow } from "@/components/ui/states";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { useAuth } from "@/app/auth/auth-context";
import { useUpload } from "@/lib/use-upload";
import { ApiError } from "@/lib/api-client";
import { dateTimeFmt } from "@/lib/format";
import { errCode, isFeatureDisabled } from "@/lib/use-resource";
import { docTypeLabel } from "@/features/vault/signature-vocab";
import * as api from "@/lib/my-signature-api";
import type { SigningProof } from "@/lib/signing-proof";
import { SignaturePad, type SignaturePadHandle } from "./signature-pad";

const IMAGE_TYPES = "image/png,image/jpeg,image/webp";
const lang = (): "fr" | "en" => (String(i18n.language || "").startsWith("en") ? "en" : "fr");

/** Signing-history rows per page. One more is asked for, to know if there is a next. */
const HISTORY_PAGE = 25;

/**
 * Upload is a choice beside Draw, so it looks like Draw: a secondary button,
 * not an underlined link. The trigger is still the engine's `<label>` around
 * its file input, so the preview, the percentage and the compression stay.
 */
const UPLOAD_BUTTON =
  "btn-surface inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-[11px] px-3 text-[13px] font-semibold transition-all focus-within:ring-2 focus-within:ring-ring";

/**
 * One upload that waits for a proof: pick (or draw), preview, then Save asks
 * for the passkey, password or code, and only then sends. The proof is held
 * for the one request it was asked for.
 */
function useProvenUpload(send: (file: File, proof: SigningProof, onProgress: (p: number) => void, signal: AbortSignal) => Promise<unknown>, onDone: () => void) {
  const proof = React.useRef<SigningProof | null>(null);
  const upload = useUpload<unknown>({
    profile: "brand",
    autoStart: false,
    send: (file, ctx) => send(file, proof.current as SigningProof, ctx.onProgress, ctx.signal),
    onAllComplete: () => {
      proof.current = null;
      onDone();
    },
  });
  return { upload, proof };
}

function MarkCard({
  kind,
  current,
  userId,
  confirmSign,
  onChanged,
}: {
  kind: api.MarkKind;
  current: api.Mark | null;
  userId: string;
  confirmSign: ReturnType<typeof useSigningProof>[0];
  onChanged: () => void;
}) {
  const toast = useToast();
  const [confirm, confirmUi] = useConfirm();
  const pad = React.useRef<SignaturePadHandle>(null);
  const [drawing, setDrawing] = React.useState(false);
  const [padEmpty, setPadEmpty] = React.useState(true);
  const source = React.useRef<"DRAWN" | "UPLOADED">("UPLOADED");
  const { upload, proof } = useProvenUpload(
    (file, p, onProgress, signal) => api.setMark(kind, file, p, source.current, onProgress, signal),
    () => {
      toast.success(kind === "signature" ? tr("Your signature is saved.") : tr("Your name stamp is saved."));
      upload.reset();
      setDrawing(false);
      onChanged();
    },
  );
  const item = upload.items[0] ?? null;
  const busy = upload.busy;
  const isSignature = kind === "signature";
  const title = isSignature ? tr("Signature") : tr("Name Stamp");

  async function save() {
    if (drawing) {
      const file = await pad.current?.toFile();
      if (!file) return;
      source.current = "DRAWN";
      await upload.pick([file]);
    }
    const p = await confirmSign(api.markTarget(userId), { fresh: true });
    if (!p) return;
    proof.current = p;
    const r = await upload.start();
    if (!r.ok) {
      const failed = upload.items.find((i) => i.state === "error");
      if (failed?.error) toast.error(failed.error);
    }
  }

  async function remove() {
    const ok = await confirm({
      title: isSignature ? tr("Remove your signature?") : tr("Remove your name stamp?"),
      body: tr("Documents you already signed keep it. You can add a new one at any time."),
      confirmLabel: tr("Remove"),
      destructive: true,
    });
    if (!ok) return;
    const p = await confirmSign(api.markTarget(userId), { fresh: true });
    if (!p) return;
    try {
      await api.removeMark(kind, p);
      toast.success(isSignature ? tr("Your signature is removed.") : tr("Your name stamp is removed."));
      onChanged();
    } catch (e) {
      toast.error(message(e));
    }
  }

  const preview = item?.previewUrl || (!drawing && current?.image) || null;

  return (
    <SettingsCard
      title={title}
      desc={
        isSignature
          ? tr("Draw it here or upload a scan on a plain background. It prints exactly as it looks here. Every change is emailed to you.")
          : tr("Your rectangular name stamp, uploaded as a scan. It prints to the right of your signature, exactly as uploaded.")
      }
    >
      <div className="flex flex-col gap-3">
        {drawing ? (
          <SignaturePad ref={pad} onChange={setPadEmpty} />
        ) : preview ? (
          <img
            src={preview}
            alt={title}
            className={`max-w-xs rounded-md border bg-background object-contain p-2 ${isSignature ? "h-24" : "h-20"}`}
          />
        ) : (
          <p className="text-sm text-muted-foreground">{isSignature ? tr("No signature yet.") : tr("No name stamp yet.")}</p>
        )}
        {current && !drawing && !item && (
          <p className="micro">{tv("Set {{date}}", { date: dateTimeFmt(current.set_at) })}</p>
        )}
        {item && item.state !== "idle" && (
          <UploadProgress state={item.state} percent={item.percent} error={item.error} />
        )}
        <div className="flex flex-wrap items-center gap-2">
          {isSignature && !drawing && (
            <Button type="button" variant="outline" size="sm" icon={null} disabled={busy} onClick={() => { upload.reset(); setDrawing(true); }}>
              {tr("Draw")}
            </Button>
          )}
          {!drawing && (
            <FilePicker
              variant="inline"
              accept={IMAGE_TYPES}
              disabled={busy}
              triggerClassName={UPLOAD_BUTTON}
              trigger={current || item ? tr("Upload Another") : tr("Upload")}
              onPick={(files) => {
                source.current = "UPLOADED";
                upload.reset();
                void upload.pick(files);
              }}
            />
          )}
          {(drawing ? !padEmpty : Boolean(item && item.state !== "success")) && (
            <Button type="button" size="sm" loading={busy} onClick={() => void save()}>
              {isSignature ? tr("Save Signature") : tr("Save Name Stamp")}
            </Button>
          )}
          {(drawing || item) && (
            <Button type="button" variant="ghost" size="sm" icon={null} disabled={busy} onClick={() => { upload.reset(); setDrawing(false); }}>
              {tr("Cancel")}
            </Button>
          )}
          {current && !drawing && !item && (
            <Button type="button" variant="ghost" size="sm" icon={null} onClick={() => void remove()}>
              {tr("Remove")}
            </Button>
          )}
        </div>
      </div>
      {confirmUi}
    </SettingsCard>
  );
}

function SealUpload({
  company,
  userId,
  confirmSign,
  onChanged,
}: {
  company: api.SealBoard["companies"][number];
  userId: string;
  confirmSign: ReturnType<typeof useSigningProof>[0];
  onChanged: () => void;
}) {
  const toast = useToast();
  const { upload, proof } = useProvenUpload(
    (file, p, onProgress, signal) => api.setSeal(company.entity_id, file, p, onProgress, signal),
    () => {
      toast.success(tr("The company seal is saved."));
      upload.reset();
      onChanged();
    },
  );
  const item = upload.items[0] ?? null;

  async function save() {
    const p = await confirmSign(api.markTarget(userId), { fresh: true });
    if (!p) return;
    proof.current = p;
    const r = await upload.start();
    if (!r.ok) {
      const failed = upload.items.find((i) => i.state === "error");
      if (failed?.error) toast.error(failed.error);
    }
  }

  // SIG-01: a picked seal is shown twice before it is saved, as uploaded and
  // as it will be saved (background removed by the server, colours as
  // scanned), on a checked ground so the transparency can be seen.
  // Asked once the engine has prepared the file, so the bytes previewed are
  // the bytes Save will send.
  const pickedFile = item && item.state !== "success" ? item.prepared : null;
  const cleaned = useQuery({
    queryKey: ["my-signature", "seal-preview", company.entity_id, item?.id ?? null],
    queryFn: ({ signal }) => api.previewSeal(company.entity_id, pickedFile as File, signal),
    enabled: Boolean(pickedFile),
    staleTime: Infinity,
    retry: false,
  });
  const alt = `${tr("Company Seal")} ${company.legal_name}`;
  const current = company.seal?.image || null;
  return (
    <div className="flex flex-col gap-2">
      {item && item.state !== "success" && item.previewUrl ? (
        <div className="flex flex-wrap gap-3">
          <figure className="flex flex-col gap-1">
            <img src={item.previewUrl} alt={alt} className="h-24 w-24 rounded-md border bg-background object-contain p-1" />
            <figcaption className="micro">{tr("As Uploaded")}</figcaption>
          </figure>
          <figure className="flex flex-col gap-1">
            {cleaned.data ? (
              <img src={cleaned.data.image} alt={alt} className="seal-checker h-24 w-24 rounded-md border object-contain p-1" />
            ) : (
              <div className="seal-checker flex h-24 w-24 items-center justify-center rounded-md border" role="status">
                <span className="micro">{cleaned.isError ? "" : tr("Preparing…")}</span>
              </div>
            )}
            <figcaption className="micro">{tr("Will Be Saved As")}</figcaption>
          </figure>
        </div>
      ) : current ? (
        <img src={current} alt={alt} className="seal-checker h-24 w-24 rounded-md border object-contain p-1" />
      ) : (
        <p className="text-sm text-muted-foreground">{tr("No seal yet.")}</p>
      )}
      {cleaned.data && !cleaned.data.background_removed && (
        <Callout tone="warn">
          {tr("The background is not one plain colour, so it will be kept. Scan the stamp on white paper to print it without one.")}
        </Callout>
      )}
      {cleaned.isError && <Callout tone="bad">{message(cleaned.error)}</Callout>}
      {item && item.state !== "idle" && <UploadProgress state={item.state} percent={item.percent} error={item.error} />}
      <div className="flex flex-wrap gap-2">
        <FilePicker
          variant="inline"
          accept={IMAGE_TYPES}
          disabled={upload.busy}
          triggerClassName={UPLOAD_BUTTON}
          trigger={company.seal || item ? tr("Upload Another") : tr("Upload Seal")}
          onPick={(files) => {
            upload.reset();
            void upload.pick(files);
          }}
        />
        {item && item.state !== "success" && (
          <Button type="button" size="sm" loading={upload.busy} onClick={() => void save()}>
            {tr("Save Seal")}
          </Button>
        )}
      </div>
    </div>
  );
}

function SealHolders({ company, people, onChanged }: {
  company: api.SealBoard["companies"][number];
  people: api.SealBoard["people"];
  onChanged: () => void;
}) {
  const toast = useToast();
  const initial = React.useMemo(() => new Set(company.holders.map((h) => h.user_id)), [company.holders]);
  const [chosen, setChosen] = React.useState<Set<string>>(initial);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => setChosen(new Set(initial)), [initial]);
  const dirty = chosen.size !== initial.size || [...chosen].some((id) => !initial.has(id));

  async function save() {
    setBusy(true);
    try {
      await api.setSealHolders(company.entity_id, [...chosen]);
      toast.success(tr("Who may apply the seal is saved."));
      onChanged();
    } catch (e) {
      toast.error(message(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{tr("Who May Apply It")}</legend>
      <div className="max-h-48 overflow-y-auto rounded-md border p-2">
        {people.map((p) => (
          <Checkbox
            key={p.user_id}
            label={p.full_name}
            checked={chosen.has(p.user_id)}
            onCheckedChange={(v) =>
              setChosen((prev) => {
                const next = new Set(prev);
                if (v) next.add(p.user_id);
                else next.delete(p.user_id);
                return next;
              })
            }
          />
        ))}
      </div>
      {dirty && (
        <div>
          <Button type="button" size="sm" loading={busy} onClick={() => void save()}>
            {tr("Save Holders")}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

function CompanySeals({ userId, confirmSign }: { userId: string; confirmSign: ReturnType<typeof useSigningProof>[0] }) {
  const qc = useQueryClient();
  const board = useQuery({ queryKey: ["my-signature", "seals"], queryFn: api.getSealBoard });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["my-signature"] });
  };
  return (
    <SettingsCard
      title={tr("Company Seals")}
      desc={tr("One seal per company, kept against the company rather than a person, so it stays when you leave. Tick who may apply it. Documents print it exactly as uploaded.")}
    >
      {board.isLoading ? (
        <LoadingRow />
      ) : board.error ? (
        <Callout tone="bad">{message(board.error)}</Callout>
      ) : !board.data?.companies.length ? (
        <EmptyState title={tr("No companies yet.")} />
      ) : (
        <div className="flex flex-col divide-y">
          {board.data.companies.map((c) => (
            <section key={c.entity_id} className="grid gap-4 py-4 first:pt-0 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
              <div className="flex min-w-0 flex-col gap-2">
                {/* The full legal name, wrapped: a group's companies often share
                    their first words, so a cut-off name is a guess (SIG-02). */}
                <h3 className="font-medium [overflow-wrap:anywhere]">{c.legal_name}</h3>
                <SealUpload company={c} userId={userId} confirmSign={confirmSign} onChanged={refresh} />
              </div>
              <SealHolders company={c} people={board.data.people} onChanged={refresh} />
            </section>
          ))}
        </div>
      )}
    </SettingsCard>
  );
}

/**
 * The document types a seal rule can be set for: the signable types a person
 * applies My Signature to. PROPOSAL is left out, as it was on the settings
 * page this came from: nothing produces a new one.
 */
const SEAL_RULE_TYPES = [
  "FINAL_INVOICE",
  "PROFORMA_ADVANCE",
  "QUOTATION",
  "PURCHASE_ORDER",
  "PURCHASE_REQUEST",
  "DELIVERY_NOTE",
  "TRANSIT_ORDER",
  "EMPLOYMENT_CONTRACT",
  "PAYSLIP",
  "BANK_RECONCILIATION",
  "CASH_COUNT_SHEET",
  "RECONCILIATION_STATEMENT",
  "CREDIT_NOTE",
  "PAYMENT_RECEIPT",
  "DUNNING_LETTER",
  "DEPOSIT_INVOICE",
  "REGIE_ADVANCE",
  "SOP_DOCUMENT",
  "BANK_AUTHORISATION",
  "GOODS_RECEIVED",
  "GRN",
  "CYCLE_COUNT_SHEET",
  "TRIP_SHEET",
  "WORK_ORDER",
];

/**
 * Seal Rules, per document type (14800): which of the two ticks on Apply My
 * Signature start ticked, and which types REQUIRE the company seal. A required
 * seal is applied whatever was ticked; a signer who has not been given it is
 * told so before anything is signed. A type with no rule has both ticks
 * optional and unticked.
 */
function SealRules() {
  const qc = useQueryClient();
  const toast = useToast();
  const rules = useQuery({ queryKey: ["my-signature", "seal-rules"], queryFn: api.getSealRules });
  const [busy, setBusy] = React.useState(false);

  async function set(docType: string, key: keyof api.SealRule, on: boolean) {
    const current = rules.data || {};
    const next = { ...current, [docType]: { ...(current[docType] || {}), [key]: on } };
    setBusy(true);
    try {
      await api.setSealRules(next);
      qc.setQueryData(["my-signature", "seal-rules"], next);
    } catch (e) {
      toast.error(message(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      title={tr("Seal Rules")}
      desc={tr("For each kind of document: whether it must carry the company seal, and which marks start ticked when someone signs it.")}
    >
      {rules.isLoading ? (
        <LoadingRow />
      ) : rules.error ? (
        <Callout tone="bad">{message(rules.error)}</Callout>
      ) : (
        <div className="flex flex-col divide-y">
          {SEAL_RULE_TYPES.map((t) => {
            const row = (rules.data || {})[t] || {};
            return (
              <fieldset key={t} className="grid gap-2 py-2 sm:grid-cols-[12rem_repeat(3,minmax(0,1fr))] sm:items-center">
                <legend className="text-sm font-medium sm:float-left sm:w-48">{trc(docTypeLabel(t), "document")}</legend>
                <Checkbox
                  label={tr("Requires Company Seal")}
                  checked={row.require_seal === true}
                  disabled={busy}
                  onCheckedChange={(v) => void set(t, "require_seal", v)}
                />
                <Checkbox
                  label={tr("Name Stamp Ticked")}
                  checked={row.name_stamp === true}
                  disabled={busy}
                  onCheckedChange={(v) => void set(t, "name_stamp", v)}
                />
                <Checkbox
                  label={tr("Company Seal Ticked")}
                  checked={row.company_seal === true || row.require_seal === true}
                  disabled={busy || row.require_seal === true}
                  onCheckedChange={(v) => void set(t, "company_seal", v)}
                />
              </fieldset>
            );
          })}
        </div>
      )}
    </SettingsCard>
  );
}

function History() {
  const { logout } = useAuth();
  const toast = useToast();
  const [confirm, confirmUi] = useConfirm();
  /* A page at a time. It was one read capped at 200 with no pager, so the
     201st signature was simply not on the screen that exists to show them all. */
  const history = useInfiniteQuery({
    queryKey: ["my-signature", "history", lang()],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.getHistory(lang(), { limit: HISTORY_PAGE + 1, offset: pageParam }),
    getNextPageParam: (last, all) => (last.length > HISTORY_PAGE ? all.length * HISTORY_PAGE : undefined),
  });
  const rows = React.useMemo(
    () => (history.data?.pages ?? []).flatMap((pg) => pg.slice(0, HISTORY_PAGE)),
    [history.data],
  );

  async function disown(row: api.HistoryRow) {
    const ok = await confirm({
      title: tr("Report this signature as not yours?"),
      body: tr("It is revoked at once and its verification page says so. You are signed out on every device and must set a new password from the link we email you. Your administrators are alerted with the address and device that signed."),
      confirmLabel: tr("That Wasn't Me"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.disown(row.signature_id);
    } catch (e) {
      toast.error(message(e));
      return;
    }
    // Every session has just ended, this one included.
    await logout();
  }

  return (
    <SettingsCard
      title={tr("Signing History")}
      desc={tr("Every signature you made, with the full address and device it came from. Only you see the full address; everyone else sees it masked.")}
    >
      {history.isLoading ? (
        <LoadingRow />
      ) : history.error ? (
        <Callout tone="bad">{message(history.error)}</Callout>
      ) : !rows.length ? (
        <EmptyState title={tr("You have not signed anything yet.")} />
      ) : (
        <>
        <Table>
          <THead>
            <TR>
              <TH>{tr("Document")}</TH>
              <TH>{trc("Signed", "date")}</TH>
              <TH>{tr("Method")}</TH>
              <TH>{tr("IP Address")}</TH>
              <TH>{tr("Device")}</TH>
              <TH>{tr("Status")}</TH>
              <TH>
                <span className="sr-only">{tr("Actions")}</span>
              </TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.signature_id}>
                <TD>
                  <div className="font-medium">{r.document_number || r.entity_ref}</div>
                  <div className="micro">{trc(docTypeLabel(r.doc_type), "document")}</div>
                </TD>
                <TD className="whitespace-nowrap">{dateTimeFmt(r.signed_at)}</TD>
                <TD>{r.assurance_words || ""}</TD>
                <TD className="font-mono text-xs">{r.ip || ""}</TD>
                <TD className="max-w-[16rem] truncate text-xs" title={r.user_agent || ""}>{deviceInWords(r.device || "") || r.user_agent || ""}</TD>
                <TD>
                  {r.disowned_at ? tr("Reported Not Mine") : r.status === "REPLACED" ? tr("Replaced") : r.revoked_at ? trc("Revoked", "feminine") : tr("Valid")}
                </TD>
                <TD>
                  {!r.disowned_at && (
                    <Button type="button" variant="ghost" size="sm" icon={null} onClick={() => void disown(r)}>
                      {tr("That Wasn't Me")}
                    </Button>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
        {history.hasNextPage && (
          <div className="mt-3 flex justify-center">
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={history.isFetchingNextPage}
              onClick={() => void history.fetchNextPage()}
            >
              {tr("Load More")}
            </Button>
          </div>
        )}
        </>
      )}
      {confirmUi}
    </SettingsCard>
  );
}

export function MySignaturePage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [confirmSign, signUi] = useSigningProof();
  const mine = useQuery({ queryKey: ["my-signature", "overview"], queryFn: api.getMySignature });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["my-signature"] });
  };
  const userId = user?.user_id || "";
  // The tenant has signatures switched off: say so, in words, instead of the
  // gate's "Feature 'signatures' is off for this tenant", and draw no cards
  // that every action on would refuse.
  const off = isFeatureDisabled(errCode(mine.error));

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="My Workspace" to="/workspace" />}
        title={tr("My Signature")}
        description={tr("Your signature, your name stamp and the company seals you may apply. Only you can change them, after confirming it's you, and every change is emailed to you.")}
      />
      <HubTabs />
      {off ? (
        <Callout tone="info">{tr("Signatures are not turned on for your company.")}</Callout>
      ) : mine.error instanceof ApiError || mine.error ? (
        <Callout tone="bad">{message(mine.error)}</Callout>
      ) : mine.isLoading || !mine.data ? (
        <LoadingRow />
      ) : (
        <div className="mt-2 flex flex-col gap-5">
          <div className="grid gap-5 lg:grid-cols-2">
            <MarkCard kind="signature" current={mine.data.signature} userId={userId} confirmSign={confirmSign} onChanged={refresh} />
            <MarkCard kind="name-stamp" current={mine.data.name_stamp} userId={userId} confirmSign={confirmSign} onChanged={refresh} />
          </div>
          {mine.data.seals.length > 0 && (
            <SettingsCard title={tr("Seals You May Apply")}>
              <div className="flex flex-wrap gap-4">
                {mine.data.seals.map((s) => (
                  <figure key={s.entity_id} className="flex flex-col items-center gap-1">
                    {s.image && <img src={s.image} alt="" className="h-20 w-20 rounded-md border bg-background object-contain p-1" />}
                    <figcaption className="micro">{s.legal_name}</figcaption>
                  </figure>
                ))}
              </div>
            </SettingsCard>
          )}
          {mine.data.can_manage_seals && <CompanySeals userId={userId} confirmSign={confirmSign} />}
          {mine.data.can_manage_seals && <SealRules />}
          <History />
        </div>
      )}
      {signUi}
    </section>
  );
}
