/**
 * Signing a document, wherever the document lives.
 *
 * ── Why this is not inside signatures.tsx ──────────────────────────────────
 * It was, and that made the signatures engine reachable from exactly one
 * screen: Vault → Signatures, which asks you to TYPE a document reference and a
 * doc type before it will do anything. Nobody raising a transit order goes
 * there, so in practice nothing was ever signed through the engine — the
 * feature was built, tested, documented and unreachable from the records it
 * exists for.
 *
 * These two components are the record-side surface. Drop `SignDocumentModal`
 * and `SignaturesOnRecord` onto any screen that owns a signable document and
 * that screen can sign and show signatures without knowing anything about the
 * engine beyond the entity ref.
 *
 * Everything the engine forbids is still forbidden here: the signer's identity
 * is resolved server-side from the session and cannot be typed, and the reason
 * is a controlled vocabulary rather than free text
 * (doc/SIGNATURE_ENGINEERING_GUIDE.md §3.12, §4.5).
 */

import { useSigningProof } from "@/components/signing/use-signing-proof";
import { currentLocale, screenLang, tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { tenant } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ErrorState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { Pill } from "@/components/ui/pill";
import { errMsg, useList, type Row } from "@/lib/use-resource";
import { dateFmt } from "@/lib/format";
import { openVaultDoc } from "@/lib/vault-file";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { isGated } from "./shared";
import { SignatureCardGrid, type SignatureMenu } from "./signature-cards";
import { CHAIN_LABEL, STATUS_LABEL, statusTone, look } from "./signature-vocab";
import { sendHint } from "./send-hint";
import { ReturnedCopyCard, type ReturnedCopy } from "./returned-copy";
import { languageName } from "@/lib/site-languages";
import { AssistToolbar } from "@/features/comms/inbox/work/assist";
import { useMailAi } from "@/features/comms/inbox/use-mail-ai";
import { SparklesIcon } from "@/components/ui/icons";
import { Checkbox } from "@/components/ui/checkbox";
import { Callout } from "@/components/ui/callout";
import { AccessLink } from "@/components/ui/access-link";
import { getApplyOptions, type ApplyOptions } from "@/lib/my-signature-api";
import { LoadedEmailWindow, type EmailWindowHandle } from "@/components/mail/loaded-email-window";
import { useCan, useCanUseModule } from "@/lib/route-access";
import { SignatoryAsk } from "@/components/signatory-ask";
import { useSignatoryAsk } from "@/lib/use-signatory-ask";
import { nameSignatory, type WhoMaySign } from "@/lib/signatory-api";
import { findByName, sameName } from "@praxis/shared/rules/signatory-name";

/**
 * Sign as the current user.
 *
 * The only inputs are WHICH METHOD and WHY. Everything else — who is signing,
 * what they are attesting to, the content fingerprint — is resolved server-side
 * from the session and the document.
 */
export function SignDocumentModal({
  open,
  entityRef,
  docType,
  onClose,
  onSaved,
  reasonCode,
}: {
  open: boolean;
  entityRef: string;
  docType: string;
  onClose: () => void;
  onSaved: () => void;
  /** Preselect the reason (a payslip's receipt opens on "Acknowledged"). */
  reasonCode?: string;
}) {
  const [menu, setMenu] = React.useState<SignatureMenu | null>(null);
  // My Signature (14800): what this person can apply, and the ticks' defaults
  // for this document type (My Signature › Seal Rules).
  const [mine, setMine] = React.useState<ApplyOptions | null>(null);
  const [addStamp, setAddStamp] = React.useState(false);
  const [addSeal, setAddSeal] = React.useState(false);
  const [preset, setPreset] = React.useState<string | null>(null);
  const [reason, setReason] = React.useState("");
  const [reasons, setReasons] = React.useState<Row[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirmSign, signUi] = useSigningProof();
  // POST /signatures/internal is `approve` on the vault (MOD-64).
  const can = useCan("MOD-64");

  React.useEffect(() => {
    if (!open || !docType) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setMenu(null);
    (async () => {
      try {
        const m = await tenant<SignatureMenu>(
          `/signatures/menu?doc_type=${encodeURIComponent(docType)}&lang=${screenLang()}`,
        );
        if (cancelled) return;
        setMenu(m);
        setPreset(m.default ?? m.cards[0]?.preset_code ?? null);
        const o = await getApplyOptions(docType).catch(() => {
          /* @silent:storage: without My Signature the dialog still offers the cards. */
          return null;
        });
        if (cancelled) return;
        setMine(o);
        setAddStamp(Boolean(o?.has_name_stamp && o.defaults.name_stamp));
        setAddSeal(Boolean(o?.seals.length && o.defaults.company_seal));
      } catch (e) {
        if (!cancelled) setError(errMsg(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, docType]);

  React.useEffect(() => {
    if (!open) return;
    setReason(reasonCode || "");
    // The signing reason is a controlled vocabulary, never free text — free
    // text on a legal seal is a liability field.
    // The reason is printed on the seal, so it is offered in the language the
    // operator is working in — the catalogue carries both, and picking
    // `label_en` unconditionally put "Approved for dispatch" in a French
    // dropdown and then on a French document.
    tenant<Row[]>("/signatures/reasons")
      .then((r) => setReasons(Array.isArray(r) ? r : []))
      .catch(() => setReasons([]));
  }, [open, reasonCode]);

  const sealRequired = Boolean(mine?.defaults.require_seal);
  const sealMissing = sealRequired && !mine?.seals.length;

  async function submit(apply = false) {
    if ((!apply && !preset) || !docType) return;
    // The signer's passkey, password or emailed code: signing proof.
    const proof = await confirmSign({ entityRef, docType });
    if (!proof) return;
    setBusy(true);
    setError(null);
    try {
      await tenant("/signatures/internal", {
        method: "POST",
        body: {
          entity_ref: entityRef,
          doc_type: docType,
          ...(apply
            ? {
                apply_my_signature: true,
                add_name_stamp: addStamp,
                add_company_seal: addSeal || sealRequired,
              }
            : { preset_code: preset }),
          ...(reason ? { sign_reason: reason } : {}),
          proof,
        },
      });
      onSaved();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr("Sign This Document")}
      description={tr("Signed as you, confirmed with your passkey, your password or an emailed code.")}
      size="lg"
    >
      {signUi}
      <div className="space-y-4">
        {loading ? (
          <SkeletonTable />
        ) : menu ? (
          <>
            {mine?.has_signature ? (
              <div className="flex flex-col gap-2 rounded-md border p-3">
                {mine.has_name_stamp && (
                  <Checkbox
                    label={tr("Add My Name Stamp")}
                    checked={addStamp}
                    onCheckedChange={setAddStamp}
                  />
                )}
                {mine.seals.length > 0 && (
                  <Checkbox
                    label={sealRequired ? tr("Add Company Seal (Required)") : tr("Add Company Seal")}
                    checked={addSeal || sealRequired}
                    disabled={sealRequired}
                    onCheckedChange={setAddSeal}
                  />
                )}
                {sealMissing && (
                  <Callout tone="warn">
                    {tr("This document must carry the company seal, and you have not been given it. Ask an administrator to give it to you on My Signature.")}
                  </Callout>
                )}
              </div>
            ) : mine ? (
              <Callout tone="info">
                {tr("Set up your signature once, then apply it anywhere with one click.")}{" "}
                <AccessLink to="/workspace/my-signature">{tr("Open My Signature")}</AccessLink>
              </Callout>
            ) : null}
            <Field label={tr("How Do You Want to Sign?")}>
              <SignatureCardGrid
                menu={menu}
                value={preset}
                onChange={setPreset}
              />
            </Field>
            {/* @prose:keep what is typed here is printed on the document. */}
            <Field label={tr("Reason")} hint={tr("Printed on the signature stamp.")}>
              <Select
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              >
                <option value="">{tr("No reason given")}</option>
                {reasons.map((r) => (
                  <option
                    key={String(r.reason_code)}
                    value={String(r.reason_code)}
                  >
                    {String(
                      (currentLocale().startsWith("fr")
                        ? r.label_fr
                        : r.label_en) ?? r.reason_code,
                    )}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        ) : null}
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          {can("approve") && (
            <Button
              variant={mine?.has_signature ? "outline" : undefined}
              onClick={() => void submit(false)}
              loading={busy}
              disabled={!preset || busy || sealMissing}
            >
              {tr("Sign")}
            </Button>
          )}
          {mine?.has_signature && can("approve") && (
            <Button onClick={() => void submit(true)} loading={busy} disabled={busy || sealMissing}>
              {tr("Apply My Signature")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/**
 * The signatures already on one record, as the seals they print as.
 *
 * Deliberately NOT the vault page's table. On a record screen the question is
 * "is this document attested, by whom, and does the signature still cover what
 * it says now?" — three facts, not eight columns. AMENDED is called out in
 * words rather than shown as a status chip among others, because it is the one
 * state that means somebody must do something.
 *
 * Renders nothing at all when the tenant does not have signatures switched on,
 * or when there is nothing to show: a record screen must not sprout an empty
 * panel for a feature its tenant never bought.
 */
export function SignaturesOnRecord({
  entityRef,
  title,
  refreshKey = 0,
}: {
  entityRef: string;
  /** Bump to re-read after signing — the list is not otherwise told. */
  refreshKey?: number;
  /** Rendered as a heading, by this component, ONLY when there is something to
   *  head. The caller cannot wrap it in a section of its own: it would print an
   *  empty panel for a tenant whose signatures are switched off, which is worse
   *  than saying nothing. */
  title?: string;
}) {
  const { rows, error, errorCode, reload } = useList(
    entityRef
      ? `/signatures?entity_ref=${encodeURIComponent(entityRef)}&lang=${screenLang()}`
      : null,
  );
  React.useEffect(() => {
    if (refreshKey) reload();
    // `reload` is stable per resource; re-running on its identity would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);
  if (isGated(errorCode) || error) return null;
  if (rows === null) return <SkeletonTable />;
  if (!rows.length) return null;

  return (
    <div className="space-y-2">
      {title ? (
        <div className="micro text-muted-foreground">{title}</div>
      ) : null}
      {rows.map((r: Row) => {
        const status = String(r.status || "");
        const amended = status === "AMENDED";
        return (
          <div
            key={String(r.signature_id)}
            className="rounded-lg border border-[rgb(var(--ink)/0.1)] px-3 py-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-foreground">
                {String(r.signer_name || "—")}
              </span>
              {r.signer_role ? (
                <span className="text-sm text-muted-foreground">
                  {String(r.signer_role)}
                </span>
              ) : null}
              <Pill tone={statusTone(status)}>
                {trc(look(STATUS_LABEL, status, status), "signature")}
              </Pill>
            </div>
            <div className="mt-0.5 text-sm text-muted-foreground">
              {r.sign_reason_words ? (
                <span>{String(r.sign_reason_words)} · </span>
              ) : null}
              {dateFmt(r.signed_at)}
              {r.assurance_words ? (
                <span> · {String(r.assurance_words)}</span>
              ) : null}
            </div>
            {amended ? (
              <p className="mt-1 text-sm text-[rgb(var(--bad))]">
                {tr(
                  "The document changed after this was signed, so the signature no longer covers what it says now.",
                )}
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/* ── Asking somebody ELSE to sign ─────────────────────────────────────────── */

type Candidate = {
  source: "ON_FILE";
  source_ref: string;
  full_name: string;
  party_role: string | null;
  email: string;
  language: string | null;
  /** The language this person is asked in, worked out by the server: theirs, the client's, else English. */
  asked_in?: Lang;
  is_primary: boolean;
};
type Lang = "en" | "fr";
type Candidates = {
  counterparty: {
    party_id: string;
    party_name: string;
    party_language: string | null;
    signatories: Candidate[];
  } | null;
  internal: Candidate[];
  /** Who may sign it for the client; when nobody, the window asks for one (SIG-23). */
  signatories?: WhoMaySign;
  /** Our side has signed: nobody of ours is left to ask. */
  signed_by_us?: boolean;
  /** What the email says, ready to leave: `text` in `language`, and the same words in each language. */
  message?: { language: string; text: string; texts?: Record<Lang, string> } | null;
  max_overrides: number;
};
/** A party as the request will store it. `override_reason` only ever on an OVERRIDE. */
type PartyDraft = {
  party_kind: "ISSUER" | "COUNTERPARTY" | "WITNESS";
  source: "ON_FILE" | "OVERRIDE";
  source_ref?: string;
  full_name: string;
  party_role?: string;
  email: string;
  language?: Lang;
  override_reason?: string;
};

/** Somebody on file, as a party. Our own people sign in the app and are written to by nobody. */
const partyOf = (c: Candidate, kind: PartyDraft["party_kind"]): PartyDraft => ({
  party_kind: kind,
  source: "ON_FILE",
  source_ref: c.source_ref,
  full_name: c.full_name,
  ...(c.party_role ? { party_role: c.party_role } : {}),
  email: c.email,
  ...(c.asked_in ? { language: c.asked_in } : {}),
});

/** The most the server keeps of the message. */
const MESSAGE_MAX = 2000;

/** The company's own address is a mailbox, not a person: whoever reads it there signs only if they are on the list. */
const isMailbox = (p: Pick<PartyDraft, "source" | "full_name">, who: WhoMaySign | undefined) => Boolean(who && p.source === "ON_FILE" && sameName(p.full_name, who.company));
/** May this person sign it? Always, where no list is kept (SIG-23). The server refuses by the same rule. */
const maySign = (p: Pick<PartyDraft, "source" | "full_name">, who: WhoMaySign | undefined) => !who || isMailbox(p, who) || Boolean(findByName(who.people, p.full_name));

const keyOf = (p: PartyDraft) => `${p.source}:${p.source_ref || p.email}`;

/**
 * Send a document out for signature.
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠  THE SENDER PICKS PEOPLE, NOT ADDRESSES.
 *
 *    Q7 = C is forbidden (guide §6.3): there is no path where a signer
 *    supplies the address their own OTP is sent to, and the sender typing it
 *    for them is the same disclosure wearing a different hat. So the list on
 *    the left is `GET /signature-requests/candidates` — rows the tenant
 *    already holds, returned with the `source_ref` the request stores.
 *
 *    The hand-entered signatory is available, capped at ONE, and REQUIRES A
 *    REASON — which the Certificate of Completion prints beside the sender's
 *    own name, so a reader can weigh the address. It is not a fallback for a
 *    lazy afternoon; it is the documented escape hatch for the client whose
 *    signatory genuinely is not on file yet.
 * ══════════════════════════════════════════════════════════════════════════
 *
 * ── Order is the signing order ─────────────────────────────────────────────
 * Position in the list IS `sequence_no` — the server takes it from the array
 * and there is no second field to disagree with it. The chain dispatches one
 * link at a time, so "who goes first" is a real decision and the list is
 * reorderable rather than sorted for us.
 *
 * ── The one sender boolean ─────────────────────────────────────────────────
 * Paper, and nothing else (§1.5(a)). Every digital card is
 * AES_OTP: STAMP and DRAWN differ in appearance and never in legal weight, so
 * a sender choosing between them would be picking a LOOK on the signer's
 * behalf — the one choice the signer was meant to make.
 */
export function SendForSignatureModal({
  open,
  entityRef,
  docType,
  onClose,
  onSent,
}: {
  open: boolean;
  entityRef: string;
  docType: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const [cands, setCands] = React.useState<Candidates | null>(null);
  const [parties, setParties] = React.useState<PartyDraft[]>([]);
  const [message, setMessage] = React.useState("");
  const [allowPaper, setAllowPaper] = React.useState(true);
  const [expiresInDays, setExpiresInDays] = React.useState("14");
  const [manual, setManual] = React.useState<PartyDraft | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** The top of the email the first link leaves in (MAI-40). */
  const mail = React.useRef<EmailWindowHandle>(null);
  // Send creates the request and dispatches it: POST /signature-requests and
  // …/:id/dispatch, both `create` on the vault (MOD-64).
  const can = useCan("MOD-64");
  const toast = useToast();

  React.useEffect(() => {
    if (!open || !entityRef || !docType) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setParties([]);
    setManual(null);
    setMessage("");
    (async () => {
      try {
        const r = await tenant<Candidates>(
          `/signature-requests/candidates?entity_ref=${encodeURIComponent(entityRef)}&doc_type=${encodeURIComponent(docType)}`,
        );
        if (cancelled) return;
        setCands(r);
        setMessage(r.message?.text ?? "");
        /*
         * Pre-select the counterparty's primary contact, and nobody else; when
         * they may not sign this and somebody on file may, that person.
         *
         * It is right almost every time and it is one click to change — but an
         * internal countersignature is NOT pre-selected, because adding our own
         * name to a chain is a decision, and a chain that silently includes us
         * is one somebody has to notice to remove.
         */
        const theirs = r.counterparty?.signatories ?? [];
        const listed = (c: Candidate) => maySign(c, r.signatories) && !isMailbox(c, r.signatories);
        const primary =
          theirs.find((c) => c.is_primary && listed(c)) || theirs.find(listed) || theirs.find((c) => c.is_primary) || theirs[0];
        if (primary) setParties([partyOf(primary, "COUNTERPARTY")]);
      } catch (e) {
        if (!cancelled) setError(errMsg(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, entityRef, docType]);

  const has = (c: Candidate) =>
    parties.some((p) => p.source_ref === c.source_ref);

  function toggle(c: Candidate, kind: PartyDraft["party_kind"]) {
    setParties((prev) =>
      prev.some((p) => p.source_ref === c.source_ref)
        ? prev.filter((p) => p.source_ref !== c.source_ref)
        : [...prev, partyOf(c, kind)],
    );
  }

  // The ready-made message follows whoever is written to first. One the sender
  // has touched is theirs: it is never put into another language for them.
  const written = cands?.message;
  const writtenTo = parties.find((p) => p.party_kind !== "ISSUER")?.language ?? (written?.language as Lang | undefined);
  React.useEffect(() => {
    const ready = written?.texts;
    if (!ready || !writtenTo) return;
    setMessage((now) => (Object.values(ready).includes(now) ? ready[writtenTo] : now));
  }, [written, writtenTo]);

  function move(i: number, by: number) {
    setParties((prev) => {
      const next = [...prev];
      const j = i + by;
      if (j < 0 || j >= next.length) return prev;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  // Only what the client signs is held to the list: a chain of our own people is not.
  const outside = parties.find((p) => p.party_kind === "COUNTERPARTY");
  const who = cands?.signatories;
  // A person is added beside their name below. Only a mailbox leaves the name to be asked for.
  const mailbox = outside && isMailbox(outside, who) ? outside : null;
  const signer = useSignatoryAsk(outside && who ? { ...who, needed: who.needed && mailbox !== null } : null, mailbox && { email: mailbox.email });
  const strangers = parties.filter((p) => p.party_kind === "COUNTERPARTY" && !maySign(p, who));
  const [listing, setListing] = React.useState<string | null>(null);

  async function addToList(p: PartyDraft) {
    setListing(keyOf(p));
    setError(null);
    try {
      const now = await nameSignatory({ entity_ref: entityRef, doc_type: docType }, { full_name: p.full_name.trim(), role: p.party_role?.trim() || null, email: p.email.trim() });
      setCands((c) => (c ? { ...c, signatories: now } : c));
      toast.success(tv("{{name}} can now sign this for {{company}}.", { name: p.full_name, company: now?.company ?? "" }));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setListing(null);
    }
  }

  const overrides = parties.filter((p) => p.source === "OVERRIDE").length;
  const manualReady =
    manual !== null &&
    manual.full_name.trim().length > 0 &&
    /.+@.+\..+/.test(manual.email) &&
    (manual.override_reason || "").trim().length >= 3;

  async function submit() {
    if (!parties.length || strangers.length) return;
    // Both are asked, so that what is missing in either is said at once.
    const choice = mail.current ? mail.current.choice() : {};
    const named = signer.read();
    if (!choice || !named) return;
    setBusy(true);
    setError(null);
    try {
      /*
       * Create, then dispatch. Two calls because they are two acts: a DRAFT
       * request is a chain nobody has been emailed about yet, and the service
       * keeps that state deliberately (you can void a draft without anybody
       * ever having seen a link). The screen does both because "send for
       * signature" is one intention — but if the dispatch fails the request
       * survives as a draft on the record rather than vanishing, and the
       * chain panel offers "Send next link".
       */
      const created = await tenant<{
        request_id: string;
        parties?: { party_kind: string; status: string; full_name: string }[];
      }>(
        "/signature-requests",
        {
          method: "POST",
          body: {
            entity_ref: entityRef,
            doc_type: docType,
            parties,
            ...named,
            ...(message.trim() ? { message: message.trim() } : {}),
            allow_paper: allowPaper,
            ...(Number(expiresInDays) > 0
              ? { expires_in_days: Number(expiresInDays) }
              : {}),
          },
        },
      );
      /*
       * One of ours is next and has not signed. No link is sent to a colleague:
       * they sign on the document itself, and nobody outside may be asked before
       * they have. So the request waits, and the sender is told what for.
       */
      const first = created.parties?.find((p) => p.status !== "SIGNED");
      if (first?.party_kind === "ISSUER") {
        toast.info(tv("Saved. {{name}} signs first, on the document itself. Then use Send Next Link.", { name: first.full_name }));
      } else {
        await tenant(
          `/signature-requests/${encodeURIComponent(created.request_id)}/dispatch`,
          {
            method: "POST",
            body: Object.keys(choice).length ? { mail: choice } : {},
          },
        );
      }
      onSent();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const fr = currentLocale().startsWith("fr");

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr("Send for Signature")}
      description={tr("Each signatory gets their own link, in order. They confirm a code sent to their own address. You never type it for them.")}
      size="lg"
    >
      <div className="space-y-4">
        {loading ? (
          <SkeletonTable />
        ) : (
          <>
            {cands?.counterparty ? (
              <Field
                label={tv("Signatories at {{name}}", { name: cands.counterparty.party_name })}
                about={tr("Add someone on the client's file rather than typing an address.")}
              >
                <div className="space-y-1">
                  {cands.counterparty.signatories.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {tr(
                        "Nobody on this client's file has an email address yet.",
                      )}
                    </p>
                  ) : (
                    cands.counterparty.signatories.map((c) => (
                      <CandidateRow
                        key={c.source_ref}
                        c={c}
                        checked={has(c)}
                        onToggle={() => toggle(c, "COUNTERPARTY")}
                      />
                    ))
                  )}
                </div>
              </Field>
            ) : null}

            {cands?.signed_by_us && cands.counterparty ? null : (
            <Field
              label={tr("Countersign from Your Side")}
              about={tr("Adds one of your own people to the signing chain.")}
            >
              <Select
                value=""
                onChange={(e) => {
                  const c = cands?.internal.find(
                    (x) => x.source_ref === e.target.value,
                  );
                  if (c && !has(c)) toggle(c, "ISSUER");
                }}
              >
                <option value="">{tr("Add a colleague…")}</option>
                {(cands?.internal || [])
                  .filter((c) => !has(c))
                  .map((c) => (
                    <option key={c.source_ref} value={c.source_ref}>
                      {c.full_name}
                      {c.party_role ? ` · ${c.party_role}` : ""}
                    </option>
                  ))}
              </Select>
            </Field>
            )}

            {/* The one hand-entered signatory. Capped, attributed, and it costs
                a reason — which the certificate prints. */}
            {manual === null ? (
              overrides < (cands?.max_overrides ?? 1) ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setManual({
                      party_kind: "COUNTERPARTY",
                      source: "OVERRIDE",
                      full_name: "",
                      email: "",
                      language: writtenTo ?? "en",
                      override_reason: "",
                    })
                  }
                >
                  {tr("Someone not on file…")}
                </Button>
              ) : null
            ) : (
              <div className="space-y-2 rounded-lg border border-[rgb(var(--warn))]/40 bg-[rgb(var(--warn-fill)/0.08)] p-3">
                <p className="text-xs text-muted-foreground">
                  {tr(
                    "You are vouching for this address. Your name and the reason below are printed on the certificate of completion.",
                  )}
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Field label={tr("Full Name")}>
                    <Input
                      value={manual.full_name}
                      onChange={(e) =>
                        setManual({ ...manual, full_name: e.target.value })
                      }
                    />
                  </Field>
                  <Field label={tr("Role")}>
                    <Input
                      value={manual.party_role || ""}
                      onChange={(e) =>
                        setManual({ ...manual, party_role: e.target.value })
                      }
                    />
                  </Field>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Field label={tr("Email")}>
                    <Input
                      type="email"
                      value={manual.email}
                      onChange={(e) =>
                        setManual({ ...manual, email: e.target.value })
                      }
                    />
                  </Field>
                  <Field label={tr("Language")}>
                    <Select
                      value={manual.language}
                      onChange={(e) =>
                        setManual({ ...manual, language: e.target.value as Lang })
                      }
                    >
                      <option value="en">{languageName("en")}</option>
                      <option value="fr">{languageName("fr")}</option>
                    </Select>
                  </Field>
                </div>
                <Field label={tr("Why Is This Address Not on File?")} required>
                  <Input
                    value={manual.override_reason || ""}
                    onChange={(e) =>
                      setManual({ ...manual, override_reason: e.target.value })
                    }
                    placeholder={tr("e.g. New signatory named by the client on today's call")}
                  />
                </Field>
                <div className="flex gap-2">
                  {/* @access:open adds a signer to this dialog's unsaved list; nothing is written until Send, which asks MOD-64 create */}
                  <Button
                    size="sm"
                    disabled={!manualReady}
                    onClick={() => {
                      setParties((prev) => [...prev, manual]);
                      setManual(null);
                    }}
                  >
                    {tr("Add to the Chain")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setManual(null)}
                  >
                    {tr("Cancel")}
                  </Button>
                </div>
              </div>
            )}

            <Field
              label={tr("Signing Order")}
              /* @prose:keep the order decides WHEN each signatory is emailed. */
              hint={tr("Each link is sent when the one before it is signed.")}
            >
              {parties.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {tr("Choose at least one signatory.")}
                </p>
              ) : (
                <ol className="space-y-1" aria-label={tr("Signing Order")}>
                  {parties.map((p, i) => (
                    <li
                      key={keyOf(p)}
                      className="flex flex-wrap items-center gap-2 rounded-lg border border-[rgb(var(--ink)/0.1)] px-3 py-1.5 text-sm"
                    >
                      <span className="num w-5 text-muted-foreground">
                        {i + 1}
                      </span>
                      {/* Wide enough to read: on a phone the labels go under it, not over it. */}
                      <span className="min-w-[12rem] flex-1 break-words">
                        <span className="font-medium text-foreground">
                          {p.full_name}
                        </span>
                        <span className="text-muted-foreground">
                          {" "}
                          · {p.email}
                        </span>
                      </span>
                      {p.source === "OVERRIDE" ? (
                        <Pill tone="warn">{tr("Entered by hand")}</Pill>
                      ) : null}
                      {p.party_kind !== "ISSUER" && p.language ? (
                        <Pill tone="mute">{languageName(p.language)}</Pill>
                      ) : null}
                      <Pill tone="mute">
                        {p.party_kind === "ISSUER" ? tr("Us") : tr("Client")}
                      </Pill>
                      {/* Together on a narrow screen: never the cross alone on a line. */}
                      <span className="whitespace-nowrap">
                        <button
                          type="button"
                          aria-label={tr("Move up")}
                          className="px-1 text-muted-foreground disabled:opacity-30"
                          disabled={i === 0}
                          onClick={() => move(i, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          aria-label={tr("Move down")}
                          className="px-1 text-muted-foreground disabled:opacity-30"
                          disabled={i === parties.length - 1}
                          onClick={() => move(i, 1)}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          aria-label={tr("Remove")}
                          className="px-1 text-muted-foreground"
                          onClick={() =>
                            setParties((prev) =>
                              prev.filter((x) => keyOf(x) !== keyOf(p)),
                            )
                          }
                        >
                          ✕
                        </button>
                      </span>
                      {strangers.includes(p) ? (
                        <div className="flex basis-full flex-wrap items-center justify-between gap-2 pb-1 pl-7">
                          <Pill tone="warn">{tr("Not on the List of Who May Sign")}</Pill>
                          {can("create") ? (
                            <Button size="sm" variant="outline" loading={listing === keyOf(p)} disabled={busy || listing !== null} onClick={() => void addToList(p)}>
                              {tr("Add to Who May Sign")}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
            </Field>

            {/* One of ours first: nothing is emailed yet, so there is nothing to choose. */}
            {can("create") && parties[0] && parties[0].party_kind !== "ISSUER" ? (
              <LoadedEmailWindow
                ref={mail}
                path={`/signature-requests/email-window?entity_ref=${encodeURIComponent(entityRef)}&doc_type=${encodeURIComponent(docType)}`}
                to={parties[0].email}
                refs={cands?.counterparty ? `client:${cands.counterparty.party_id}` : ""}
                copiesAbout={tr("They read the first signatory's email. They cannot sign: the code goes to the signatory's own address.")}
                disabled={busy}
              />
            ) : null}

            <SignatoryAsk ask={signer} disabled={busy} />

            <Field
              label={tr("Message to the Signatories")}
              about={tr("Appears in the email each signatory receives.")}
            >
              <Textarea
                rows={3}
                maxLength={MESSAGE_MAX}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={sendHint(docType, fr)}
              />
            </Field>
            <WriteWithAi
              text={message}
              onText={(text) => setMessage(text.slice(0, MESSAGE_MAX))}
              language={writtenTo}
            />

            <div className="grid gap-2 sm:grid-cols-2">
              <Checkbox
                className="self-center"
                checked={allowPaper}
                onCheckedChange={setAllowPaper}
                label={tr("Allow printing and signing by hand")}
              />
              <Field label={tr("Expires After (Days)")}>
                <Input
                  type="number"
                  min={1}
                  max={365}
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(e.target.value)}
                />
              </Field>
            </div>
          </>
        )}

        {strangers.length ? (
          <Callout tone="warn">
            {tv("This cannot be sent yet: {{names}} may not sign it. Add them to who may sign, or take them out of the signing order.", { names: strangers.map((p) => p.full_name).join(", ") })}
          </Callout>
        ) : null}
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          {can("create") && (
            <Button
              onClick={submit}
              loading={busy}
              disabled={!parties.length || strangers.length > 0 || busy}
            >
              {tr("Send")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/**
 * The composers' own helper, for whoever has it. The message is written already
 * and Send never waits for this: it is for somebody who wants it said otherwise.
 */
function WriteWithAi({ text, onText, language }: { text: string; onText: (text: string) => void; language?: string }) {
  const mailAi = useMailAi();
  const mail = useCanUseModule("MOD-72");
  const [open, setOpen] = React.useState(false);
  if (!mailAi || !mail) return null;
  return (
    <div className="space-y-2">
      <Button size="sm" variant="ghost" aria-expanded={open} icon={<SparklesIcon width={16} height={16} />} onClick={() => setOpen((v) => !v)}>
        {tr("Write With AI")}
      </Button>
      {open ? <AssistToolbar getText={() => text} setText={onText} language={language === "en" || language === "fr" ? language : undefined} /> : null}
    </div>
  );
}

function CandidateRow({
  c,
  checked,
  onToggle,
}: {
  c: Candidate;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-[rgb(var(--ink)/0.04)]">
      <Checkbox
        className="min-w-0 flex-1"
        checked={checked}
        onCheckedChange={onToggle}
        label={
          <>
            <span className="font-medium text-foreground">{c.full_name}</span>
            {c.party_role ? (
              <span className="text-muted-foreground"> · {c.party_role}</span>
            ) : null}
            <span className="block text-xs text-muted-foreground">{c.email}</span>
          </>
        }
      />
      {c.is_primary ? <Pill tone="mute">{tr("Primary")}</Pill> : null}
    </div>
  );
}

/**
 * The signature chains on one record: who was ASKED, and where it got to.
 *
 * Deliberately separate from `SignaturesOnRecord`, which shows who HAS signed.
 * They answer different questions and the pair is what makes a mid-chain state
 * legible — a request `PARTIALLY_SIGNED` with one signature on the document is
 * normal, and either view alone reads as something having gone wrong.
 *
 * Renders nothing when the tenant has no external signing (`signatures.external`
 * is its own switch, separate from the portal) or when nothing has been sent.
 */
export function SignatureChainOnRecord({
  entityRef,
  title,
  refreshKey = 0,
  onChanged,
}: {
  entityRef: string;
  title?: string;
  /** Bump to re-read after sending — the list is not otherwise told. */
  refreshKey?: number;
  /** A signed copy sent back was confirmed or refused: the paper may have moved on. */
  onChanged?: () => void;
}) {
  const { rows, error, errorCode, reload } = useList(
    entityRef
      ? `/signature-requests?entity_ref=${encodeURIComponent(entityRef)}`
      : null,
  );
  const [busy, setBusy] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  // On MOD-64: sending the next link is `create` (…/dispatch), voiding is
  // `delete` (…/void). The certificate is a read.
  const can = useCan("MOD-64");
  const [confirm, confirmDialog] = useConfirm();

  React.useEffect(() => {
    if (refreshKey) reload();
    // `reload` is stable per resource; re-running on its identity would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const run = async (id: string, path: string) => {
    setBusy(id);
    setFailed(null);
    try {
      const done = await tenant<{ doc_id?: string }>(
        `/signature-requests/${encodeURIComponent(id)}/${path}`,
        { method: "POST", body: {} },
      );
      if (path === "certificate" && done?.doc_id) await openVaultDoc(done.doc_id);
      reload();
    } catch (e) {
      setFailed(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const cancel = async (id: string) => {
    const sure = await confirm({
      title: tr("Cancel this signing request?"),
      body: tr("The links already sent stop working. The signatures given so far stay on the record."),
      confirmLabel: tr("Cancel the Request"),
      cancelLabel: tr("Keep It"),
      destructive: true,
    });
    if (sure) await run(id, "void");
  };

  if (isGated(errorCode) || error) return null;
  if (rows === null) return null;
  if (!rows.length) return null;

  return (
    <div className="space-y-2">
      {confirmDialog}
      {title ? (
        <div className="micro text-muted-foreground">{title}</div>
      ) : null}
      {failed ? <ErrorState message={failed} /> : null}
      {rows.map((r: Row) => {
        const id = String(r.request_id);
        const status = String(r.status || "");
        const open = ["DRAFT", "SENT", "PARTIALLY_SIGNED"].includes(status);
        const turn = open ? (r.waiting_for as Turn | null) : null;
        const returned = open ? (r.returned_copy as ReturnedCopy | null) : null;
        // A link can leave when somebody outside has not had theirs. A colleague
        // signs on the document, and one already sent is not sent again.
        const nobodyToSend =
          turn?.party_kind === "ISSUER" ||
          (turn != null && turn.status !== "PENDING" && Number(r.party_count) - Number(r.signed_count) <= 1);
        return (
          <div
            key={id}
            className="rounded-lg border border-[rgb(var(--ink)/0.1)] px-3 py-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone={chainTone(status)}>{tr(look(CHAIN_LABEL, status, status))}</Pill>
              <span className="text-sm text-muted-foreground">
                {tv("Signed: {{n}} of {{total}}", {
                  n: String(r.signed_count ?? 0),
                  total: String(r.party_count ?? 0),
                })}
              </span>
              {r.expires_at ? (
                <span className="text-sm text-muted-foreground">
                  · {tv("expires on {{date}}", { date: dateFmt(r.expires_at) })}
                </span>
              ) : null}
              <span className="ml-auto flex gap-1">
                {open && !nobodyToSend && can("create") ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={busy === id}
                    onClick={() => run(id, "dispatch")}
                  >
                    {tr("Send Next Link")}
                  </Button>
                ) : null}
                {status === "COMPLETED" ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={busy === id}
                    onClick={() => run(id, "certificate")}
                  >
                    {tr("Certificate")}
                  </Button>
                ) : null}
                {open && can("delete") ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={busy === id}
                    onClick={() => cancel(id)}
                  >
                    {tr("Cancel the Request")}
                  </Button>
                ) : null}
              </span>
            </div>
            {returned ? (
              <div className="mt-2">
                <ReturnedCopyCard entityRef={entityRef} copy={returned} onDone={() => (reload(), onChanged?.())} />
              </div>
            ) : turn ? (
              <p className="mt-1 text-sm text-muted-foreground">{turnLine(turn)}</p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

type Turn = { full_name: string; party_kind: string; status: string };

/** Whose turn it is, and what it waits for. */
function turnLine(turn: Turn): string {
  const name = { name: turn.full_name };
  if (turn.party_kind === "ISSUER") return tv("{{name}} signs next, on the document itself.", name);
  return turn.status === "PENDING"
    ? tv("{{name}} signs next. Their link has not been sent yet.", name)
    : tv("Waiting for {{name}} to sign.", name);
}

/** Tone for a chain status. Unknown input is neutral, never a crash. */
function chainTone(status: string): "ok" | "warn" | "bad" | "mute" {
  const map: Record<string, "ok" | "warn" | "bad" | "mute"> = Object.assign(
    Object.create(null) as Record<string, "ok" | "warn" | "bad" | "mute">,
    {
      COMPLETED: "ok",
      SENT: "warn",
      PARTIALLY_SIGNED: "warn",
      DRAFT: "mute",
      DECLINED: "bad",
      AMENDED: "bad",
      EXPIRED: "bad",
      VOIDED: "mute",
    },
  );
  return Object.prototype.hasOwnProperty.call(map, status)
    ? map[status]
    : "mute";
}
