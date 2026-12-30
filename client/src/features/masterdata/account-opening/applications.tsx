/**
 * Account opening applications, staff side: the list in Clients › To Review,
 * and one application for its decision (also opened by `?application=<id>`,
 * the link the approval inbox and the team's email carry).
 *
 * The decision is the approval chain's: Approve and Decline here act on the
 * same task Control › Approvals shows, with the same checks. Send Back asks the
 * company to correct something, with the reason it is emailed.
 */
import * as React from "react";
import { tr, tv, currentLocale, trc } from "@/lib/i18n";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Pill, type Tone } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { IndexRow } from "@/components/ui/index-row";
import { SortControl } from "@/components/list-order";
import { AccessLink } from "@/components/ui/access-link";
import { ErrorState, LoadingRow, EmptyState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { useToast } from "@/components/ui/toast";
import { RecordDetails } from "@/components/record-details";
import { useListOrder } from "@/lib/list-order";
import { useResource, errMsg } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { dateFmt, dateTimeFmt } from "@/lib/format";
import { countryName } from "@/lib/names";
import * as api from "@/lib/client-applications-api";
import { standard, standardDocument } from "./form-layout";
import { openPdf } from "./open-pdf";

const STATUS: Record<api.ApplicationStatus, { label: string; tone: Tone }> = {
  AWAITING_SIGNATURE: { label: "Not Signed Yet", tone: "mute" },
  SUBMITTED: { label: "To Decide", tone: "blue" },
  RETURNED: { label: "Sent Back", tone: "warn" },
  APPROVED: { label: "Approved", tone: "ok" },
  REJECTED: { label: "Declined", tone: "bad" },
};

export function StatusPill({ status }: { status: api.ApplicationStatus }) {
  const s = STATUS[status];
  return <Pill tone={s.tone}>{tr(s.label)}</Pill>;
}

/* ── The list (Clients › To Review) ───────────────────────────────────────── */

export function ApplicationsList({
  onOpen,
  version = 0,
}: {
  onOpen: (id: string) => void;
  version?: number;
}) {
  const { sort, ...order } = useListOrder("/client-applications", "", {
    opensAs: tr("To Decide First"),
    also: [{ by: "submitted_at", label: tr("Received") }],
  });
  const rows = useResource(() => api.listApplications("OPEN", sort), [version, sort]);
  if (rows.error) return <ErrorState message={rows.error} />;
  if (rows.loading && !rows.data) return <LoadingRow label={tr("Loading…")} />;
  const list = sort
    ? rows.data || []
    : (rows.data || []).slice().sort((a, b) => turn(a.status) - turn(b.status));
  if (!list.length) {
    return (
      <EmptyState
        title={tr("No applications waiting")}
        hint={tr(
          "Signed account opening forms appear here for their decision.",
        )}
      />
    );
  }
  return (
    <>
      {list.length > 1 && <SortControl order={order} className="mb-2 justify-end" />}
      <div className="space-y-1 rounded-lg border p-1">
        {list.map((a) => (
          <IndexRow
            key={a.client_application_id}
            selected={false}
            onClick={() => onOpen(a.client_application_id)}
            changedAt={a.changed_at}
            className="items-center justify-between gap-3"
          >
            <span className="min-w-0">
              <span className="block truncate font-medium">{a.company_name}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {[
                  a.ref,
                  countryName(a.country_code),
                  a.entity_name,
                  a.submitted_at ? dateFmt(a.submitted_at) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {a.possible_matches && a.possible_matches.length ? (
                <Pill tone="warn">{tr("Possible Duplicate")}</Pill>
              ) : null}
              <StatusPill status={a.status} />
            </span>
          </IndexRow>
        ))}
      </div>
    </>
  );
}

/** What is waiting for us, before what waits for the client. */
const turn = (s: api.ApplicationStatus) =>
  ({
    SUBMITTED: 0,
    RETURNED: 1,
    AWAITING_SIGNATURE: 2,
    APPROVED: 3,
    REJECTED: 4,
  })[s];

/* ── One application ──────────────────────────────────────────────────────── */

export function ApplicationReviewModal({
  id,
  onClose,
  onDecided,
}: {
  id: string | null;
  onClose: () => void;
  onDecided: () => void;
}) {
  const app = useResource(
    () => (id ? api.getApplication(id) : Promise.resolve(null)),
    [id],
  );
  const a =
    app.data && id && app.data.client_application_id === id ? app.data : null;
  if (id && a) {
    return (
      <ApplicationBody
        app={a}
        onClose={onClose}
        onChanged={() => {
          app.reload();
          onDecided();
        }}
      />
    );
  }
  return (
    <Modal
      open={!!id}
      onClose={onClose}
      title={tr("Account Opening Application")}
      size="xl"
    >
      {app.error ? (
        <ErrorState message={app.error} />
      ) : (
        <LoadingRow label={tr("Loading…")} />
      )}
    </Modal>
  );
}

function ApplicationBody({
  app,
  onClose,
  onChanged,
}: {
  app: api.Application;
  onClose: () => void;
  onChanged: () => void;
}) {
  const can = useCan("MOD-03");
  const toast = useToast();
  const [confirm, confirmNode] = useConfirm();
  const [prompt, promptNode] = usePrompt();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const x = app.answers;
  const deciding = app.status === "SUBMITTED" && !!app.pending_task;

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      if (done) toast.success(done);
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function approve() {
    const ok = await confirm({
      title: tv("Approve {{company}}?", { company: app.company_name }),
      body: tr(
        "The client becomes active, its bank details are saved and its main contact is invited to the client portal. The company is told by email.",
      ),
      confirmLabel: tr("Approve"),
      cancelLabel: tr("Cancel"),
    });
    if (ok)
      await run(
        "approve",
        () => api.approveApplication(app.client_application_id),
        trc("Approved", "application"),
      );
  }

  async function decline() {
    const note = await prompt({
      title: tv("Decline {{company}}?", { company: app.company_name }),
      description: tr(
        "The company is told the application was not accepted, without the reason.",
      ),
      label: tr("Reason"),
      hint: tr("Kept on the record for your team."),
      multiline: true,
      validate: (v) =>
        v.trim().length < 3 ? tr("Say why it is declined") : null,
      confirmLabel: tr("Decline"),
    });
    if (note)
      await run(
        "decline",
        () => api.declineApplication(app.client_application_id, note),
        trc("Declined", "application"),
      );
  }

  async function sendBack() {
    const reason = await prompt({
      title: tr("Send back for corrections?"),
      description: tr(
        "The company is emailed this reason with its link to correct the form and sign it again.",
      ),
      label: tr("What Needs Correcting"),
      multiline: true,
      validate: (v) =>
        v.trim().length < 3 ? tr("Say what needs correcting") : null,
      confirmLabel: tr("Send Back"),
    });
    if (reason)
      await run(
        "return",
        () => api.returnApplication(app.client_application_id, reason),
        trc("Sent back", "application"),
      );
  }

  const openSigned = () =>
    run("pdf", () =>
      openPdf(
        () => api.applicationPdfUrl(app.client_application_id),
        `${app.ref}.pdf`,
      ),
    );

  const paper = (d: api.ApplicationDocument) =>
    run(`doc:${d.id}`, () => api.downloadPaper(app.client_application_id, d));

  const reg = app.labels;
  const lang: api.FormLanguage = currentLocale().startsWith("fr") ? "fr" : "en";
  /** What the company calls a field on its form, else this screen's own word. */
  const called = (key: string, word: string) =>
    standard.renamed(app.form?.fields?.[key]?.label, lang) || word;
  const paperName = (kind: string) => {
    const own = app.form?.documents?.find((d) => d.key === kind)?.label;
    const named = standardDocument(kind) ? standard.renamed(own, lang) : standard.say(own, lang);
    return named || kindLabel(kind);
  };
  // Only what this company's form asked is in the answers (15750).
  const rep = x.company.legal_representative;
  const pay = x.payment || {};
  const method = pay.method
    ? {
        TRANSFER: tr("Bank transfer"),
        SEPA_DEBIT: tr("SEPA direct debit"),
        PREPAYMENT: tr("Prepayment"),
        OTHER: pay.method_other || tr("Other"),
      }[pay.method]
    : null;
  const extras = app.extras || [];
  const collect = app.still_to_collect || [];
  const matches = app.possible_matches || [];

  const footer = (
    <div className="flex w-full flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          onClick={openSigned}
          disabled={busy === "pdf"}
        >
          {app.signed_at ? tr("Open Signed Copy") : tr("Preview Form")}
        </Button>
        {app.client_id ? (
          <AccessLink
            to={`/master/clients?focus=${app.client_id}`}
            className="inline-flex h-10 items-center px-3 text-[13px] font-semibold text-primary-ink hover:underline"
          >
            {tr("Open Client")}
          </AccessLink>
        ) : null}
      </div>
      {deciding ? (
        <div className="flex flex-wrap gap-2">
          {can("edit") ? (
            <Button variant="ghost" onClick={sendBack} disabled={!!busy}>
              {tr("Send Back")}
            </Button>
          ) : null}
          {/* @access:open the decision is checked on the approval task itself (who it is assigned to), as Control, Approvals checks it */}
          <Button variant="outline" onClick={decline} disabled={!!busy}>
            {tr("Decline")}
          </Button>
          {/* @access:open the decision is checked on the approval task itself, as above */}
          <Button variant="confirm" onClick={approve} disabled={!!busy}>
            {tr("Approve")}
          </Button>
        </div>
      ) : null}
    </div>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={app.company_name}
      description={`${app.ref} · ${app.entity_name}`}
      headerRight={<StatusPill status={app.status} />}
      size="xl"
      footer={footer}
    >
      <div className="space-y-5">
        {confirmNode}
        {promptNode}
        {error ? <Callout tone="bad">{error}</Callout> : null}

        {matches.length ? (
          <Callout tone="warn" title={tr("May already be a client")}>
            <ul className="mt-1 space-y-1">
              {matches.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-2">
                  <AccessLink
                    to={`/master/clients?focus=${m.id}`}
                    whenDenied="text"
                    className="font-medium text-primary-ink hover:underline"
                  >
                    {m.name || m.ref || m.id.slice(0, 8)}
                  </AccessLink>
                  <span className="micro">
                    {[m.ref, m.reasons.join(", ")].filter(Boolean).join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          </Callout>
        ) : null}

        {app.status === "RETURNED" && app.returned_reason ? (
          <Callout tone="info" title={trc("Sent back", "application")}>
            {app.returned_reason}
          </Callout>
        ) : null}
        {app.status === "REJECTED" && app.decided_note ? (
          <Callout tone="info" title={trc("Declined", "application")}>
            {app.decided_note}
          </Callout>
        ) : null}

        {app.mail_error || app.emails_owed ? (
          <Callout tone="warn" title={tr("Emails not sent")}>
            <p>{tr("The emails about this application did not leave, so the company may not know where it stands.")}</p>
            {app.mail_error ? <p className="micro mt-1">{app.mail_error}</p> : null}
            {can("edit") ? (
              <Button
                size="sm"
                icon={null}
                variant="outline"
                className="mt-2"
                loading={busy === "emails"}
                disabled={!!busy}
                onClick={() =>
                  void run(
                    "emails",
                    () => api.sendApplicationEmails(app.client_application_id),
                    tr("The emails are on their way."),
                  )
                }
              >
                {tr("Send Again")}
              </Button>
            ) : null}
          </Callout>
        ) : null}

        {collect.length && (deciding || app.status === "APPROVED") ? (
          <Callout tone="info" title={tr("Still to collect")}>
            {tv("Your document list also asks for {{names}}. Approving opens the account all the same, and it stays listed on the client.", {
              names: collect.map((d) => d.name).join(", "),
            })}
          </Callout>
        ) : null}

        <Section title={tr("Company")}>
          <Row label={called("company.legal_name", tr("Legal name"))}>{x.company.legal_name}</Row>
          <Row label={called("company.trade_name", tr("Trade name"))}>{x.company.trade_name}</Row>
          <Row label={called("company.legal_form", tr("Legal form"))}>{x.company.legal_form}</Row>
          <Row label={called("company.registered_address", tr("Registered office"))}>
            {addressLine(x.company.registered_address)}
          </Row>
          <Row label={called("company.register.number", reg?.register || tr("Register number"))}>
            {[x.company.register?.number, x.company.register?.authority]
              .filter(Boolean)
              .join(" · ")}
          </Row>
          <Row label={called("company.tax.number", reg?.tax || tr("Tax number"))}>{x.company.tax?.number}</Row>
          <Row label={called("company.legal_representative", tr("Legal representative"))}>
            {rep ? `${rep.first_name} ${rep.last_name}, ${rep.role}` : null}
          </Row>
          <Row label={called("company.phone", tr("Phone"))}>{x.company.phone}</Row>
          <Row label={called("company.email", tr("Email"))}>{x.company.email}</Row>
          <Row label={called("company.website", tr("Website"))}>{x.company.website}</Row>
        </Section>

        {x.billing || x.delivery || x.invoice_email || x.contacts?.accounting || x.contacts?.operations ? (
          <Section title={tr("Addresses and Contacts")}>
            <Row label={called("billing", tr("Billing address"))}>{place(x.billing)}</Row>
            <Row label={called("delivery", tr("Delivery address"))}>{place(x.delivery)}</Row>
            <Row label={called("invoice_email", tr("Invoices to"))}>{x.invoice_email}</Row>
            <Row label={called("contacts.accounting", tr("Accounting"))}>
              {contactLine(x.contacts?.accounting)}
            </Row>
            <Row label={called("contacts.operations", tr("Operations"))}>
              {contactLine(x.contacts?.operations)}
            </Row>
          </Section>
        ) : null}

        {method || pay.terms_days != null || pay.iban || pay.bic || pay.bank_name ? (
          <Section title={tr("Payment")}>
            <Row label={called("payment.method", trc("Method", "payment"))}>{method}</Row>
            <Row label={called("payment.terms_days", tr("Terms asked for"))}>
              {pay.terms_days != null
                ? tv("{{n}} days, a request, not agreed", { n: pay.terms_days })
                : null}
            </Row>
            <Row label={called("payment.iban", tr("IBAN"))}>{pay.iban}</Row>
            <Row label={called("payment.bic", tr("BIC"))}>{pay.bic}</Row>
            <Row label={called("payment.bank_name", tr("Bank"))}>{pay.bank_name}</Row>
          </Section>
        ) : null}

        {x.services?.length || x.notes ? (
          <Section title={tr("Services and Notes")}>
            <Row label={called("services", tr("Services"))}>{x.services?.join(", ")}</Row>
            <Row label={called("notes", tr("Notes"))}>{x.notes}</Row>
          </Section>
        ) : null}

        {extras.length ? (
          <Section title={tr("Your Questions")}>
            {extras.map((q) => (
              <Row key={q.id} label={standard.say(q.label, lang)}>
                {standard.say(q.shown, lang)}
              </Row>
            ))}
          </Section>
        ) : null}

        <Section title={tr("Signature")}>
          <Row
            label={tr("Signed by")}
          >{`${x.signatory.full_name}, ${x.signatory.role}`}</Row>
          <Row label={tr("Email")}>{x.signatory.email}</Row>
          <Row label={tr("Phone")}>{x.signatory.phone}</Row>
          <Row label={tr("Legal representative")}>
            {x.signatory.is_legal_representative
              ? tr("Yes")
              : tr("No, with a power of attorney")}
          </Row>
          <Row label={tr("Place and date")}>
            {[x.place, app.signed_at ? dateTimeFmt(app.signed_at) : null]
              .filter(Boolean)
              .join(", ")}
          </Row>
        </Section>

        <Section title={tr("Papers")}>
          {app.documents.length ? (
            <ul className="space-y-1">
              {app.documents.map((d) => (
                <li
                  key={d.id}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="min-w-0 truncate text-sm">
                    <span className="font-medium">{paperName(d.kind)}</span>
                    <span className="text-muted-foreground"> · {d.name}</span>
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => paper(d)}
                    disabled={busy === `doc:${d.id}`}
                  >
                    {tr("Download")}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="micro">{tr("No papers yet")}</p>
          )}
        </Section>

        <RecordDetails kind="client_application" id={app.client_application_id} readWith={app} />
      </div>
    </Modal>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      <dl className="grid gap-x-6 gap-y-1.5 sm:grid-cols-[12rem_1fr]">
        {children}
      </dl>
    </section>
  );
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  if (children === null || children === undefined || children === "")
    return null;
  return (
    <>
      <dt className="micro">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </>
  );
}

type Addr =
  | {
      line1: string;
      line2?: string;
      postal_code?: string;
      city: string;
      country_code: string;
    }
  | undefined;
function addressLine(a: Addr): string {
  if (!a) return "";
  return [
    a.line1,
    a.line2,
    [a.postal_code, a.city].filter(Boolean).join(" "),
    countryName(a.country_code),
  ]
    .filter(Boolean)
    .join(", ");
}

/** An address of its own, or "the registered office". */
function place(a?: { same_as_registered: boolean; address?: Addr }): string {
  if (!a) return "";
  return a.same_as_registered
    ? tr("Same as the registered office")
    : addressLine(a.address);
}

function contactLine(c?: { name: string; email: string; phone?: string }): string {
  return c ? [c.name, c.email, c.phone].filter(Boolean).join(" · ") : "";
}

function kindLabel(kind: string): string {
  const k: Record<string, string> = {
    REGISTER_EXTRACT: "Register extract",
    REPRESENTATIVE_ID: "Signatory's ID",
    TAX_COMPLIANCE: "Tax Compliance Certificate (ACF)",
    POWER_OF_ATTORNEY: "Power of attorney",
    SEPA_MANDATE: "Signed SEPA mandate",
    OTHER: "Other",
  };
  return tr(k[kind] || "Other");
}
