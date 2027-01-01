/**
 * Quotes: asking for a price, and seeing where each request stands.
 *
 * ASKING is the website's own form (POR-01): one component for both
 * (`components/site/quote-wizard`), opened here through a `door` that says who
 * is asking. The company, the contact and the address come from the sign-in and
 * are shown, not typed; the phone is filled in and may be corrected; a file goes
 * up as it is picked. It offers every service the company does, the website's
 * first. The server reads who the client is off the sign-in and refuses a body
 * that says otherwise (portal_quote_form.service.js).
 *
 * It also asks which OFFICE should answer, by region, when the company has offices
 * in several (owner decision, 27/12/2026). Leaving it to the team is the first
 * choice and the one already made. The website never asks.
 *
 * It is a page of its own (`?new=1`), not a sheet: six questions on a phone need
 * the whole screen, and the back button leaves it. What was typed is kept until
 * it is sent.
 *
 * A sent request is in the list at once, and opens (a sheet on a phone, a panel
 * on a desktop) with its scope, its documents and "Add a document", its stage as
 * a timeline, and the quotation that answered it (quote-request-detail.tsx, item
 * 2.9). Where a request stands is its STAGE (lean revamp §4.2), in the client's
 * words.
 *
 * MEETING 6, PR 4 (item 4.2, agreed in the meeting): this is the "Requests for
 * Quotation" line of the menu, and the offers (quotations, every offer since
 * the lean revamp) are the "Quotations" line beside it (offers.tsx).
 * `/portal/quotes` still works: portal-app redirects it to whichever of the
 * two its link meant.
 */
import * as React from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { withChunkReload } from "@/lib/report";
import {
  portalQuoteRequests,
  portalQuoteForm,
  portalCreateQuote,
  portalStageQuoteDocument,
  type PortalQuoteForm,
  type PortalQuoteRequest,
} from "@/lib/portal-api";
import { getLang } from "@/lib/i18n";
import { serviceName, type QuoteCard } from "@/lib/quote-scope";
import type { QuoteDoor } from "@/components/site/quote-wizard";
import { SelectCard } from "@/components/ui/select-card";
import { usePortal } from "../lib/portal-context";
import { usePageChrome, PageHeader } from "../shell/portal-shell";
import { Pill, IconDisc, SkeletonCards, EmptyState, ErrorCard, useLoad, useToast, errorText, type Load, RouteLine } from "../ui/kit";
import { QuoteIcon, PlusIcon, ChevronRightIcon, ChevronLeftIcon, PinIcon, DocIcon } from "../ui/icons";
import { relDayTitle } from "../lib/when";
import { ModeIcon } from "./shipment-parts";
import { QuoteRequestSheet, STAGE_TONE, stageKey } from "./quote-request-detail";
import { QuotesSwitch } from "./quotes-switch";

/** The form and its steps: loaded when somebody asks for a price, not with the list. */
const QuoteWizard = React.lazy(
  withChunkReload(() => import("@/components/site/quote-wizard").then((m) => ({ default: m.QuoteWizard }))),
);

/** The documents a portal request can be sent with (the server's own ceiling). */
const DOCS_MAX = 10;
const DOC_MAX_BYTES = 10 * 1024 * 1024;

/** "Requests for Quotation" — asking for a price, and where each request stands. */
export function RequestsPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const asking = params.get("new") === "1";
  usePageChrome(asking ? t("portal.quote.new") : null, asking ? "/portal/requests" : null);
  const navigate = useNavigate();
  const toast = useToast();
  const list = useLoad(portalQuoteRequests, "quotes");
  const [request, setRequest] = React.useState<string | null>(null);

  // A deep link to one request: "?request=<id>".
  React.useEffect(() => {
    const req = params.get("request");
    if (!req) return;
    setRequest(req);
    params.delete("request");
    setParams(params, { replace: true });
  }, [params, setParams]);

  // Between the list and the form, a page starts at its top.
  const shown = React.useRef(asking);
  React.useEffect(() => {
    if (shown.current === asking) return;
    shown.current = asking;
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [asking]);

  const ask = () => setParams({ new: "1" });

  if (asking) {
    return (
      <NewQuote
        onBack={() => navigate("/portal/requests")}
        onSent={() => {
          toast(t("portal.quote.sent"));
          list.reload();
          // Replaced, so "back" does not open an empty form.
          setParams({}, { replace: true });
        }}
      />
    );
  }

  return (
    <div>
      <QuotesSwitch value="requests" />
      <PageHeader
        title={t("portal.nav.requests")}
        action={
          <button type="button" className="pt-btn pt-btn-primary pt-btn-sm sm:!min-h-[44px] sm:!px-5 sm:!text-[0.9375rem]" onClick={ask}>
            <PlusIcon size={18} />
            {t("portal.quote.new")}
          </button>
        }
      />

      <RequestsList list={list} onNew={ask} onOpen={(q) => setRequest(q.quote_request_id)} />

      <QuoteRequestSheet
        id={request}
        onClose={() => setRequest(null)}
        onChanged={list.reload}
        onOpenQuotation={(id) => {
          setRequest(null);
          navigate(`/portal/quotations/${encodeURIComponent(id)}`);
        }}
      />
    </div>
  );
}

/** The website's quote form, opened by somebody it already knows. */
function NewQuote({ onBack, onSent }: { onBack: () => void; onSent: () => void }) {
  const { t } = useTranslation();
  const { me } = usePortal();
  const form = useLoad(portalQuoteForm, "quote-form");
  const data = form.data;

  const door: QuoteDoor | null = data && {
    draftKey: `praxis.quote.draft.${me.portal_user.portal_user_id}`,
    requester: <Requester who={data.requester} />,
    phone: data.requester.phone || "",
    documents: { maxFiles: DOCS_MAX, maxBytes: DOC_MAX_BYTES, stage: portalStageQuoteDocument },
    mustPickPort: data.port_must_pick,
    places: data.places,
    office: data.offices.length
      ? {
          regions: data.offices.map((o) => o.region),
          ask: (region, onChange) => <OfficeChoice offices={data.offices} value={region} onChange={onChange} />,
        }
      : undefined,
    send: async (body) => ({ reference: (await portalCreateQuote(body, getLang())).public_ref }),
    errorText,
    onSent,
  };

  return (
    <div className="mx-auto max-w-[860px]">
      <div className="hidden lg:block">
        <button type="button" className="pt-btn pt-btn-ghost pt-btn-sm -ml-2" onClick={onBack}>
          <ChevronLeftIcon size={18} />
          {t("portal.nav.requests")}
        </button>
      </div>
      {/* A phone already names the page in its top bar. */}
      <PageHeader title={t("portal.quote.new")} className="max-lg:sr-only lg:mt-2" />
      {form.error && !data ? <ErrorCard message={form.error} onRetry={form.reload} /> : null}
      {!data && !form.error ? <SkeletonCards count={3} /> : null}
      {data && door ? (
        <div className="pt-card pt-quote-form p-4 sm:p-7">
          <React.Suspense fallback={<SkeletonCards count={3} />}>
            <QuoteWizard services={data.groups.flatMap((g) => g.services)} groups={data.groups} door={door} />
          </React.Suspense>
        </div>
      ) : null}
    </div>
  );
}

/** Who the request will say is asking, read off the sign-in: shown, never asked. */
function Requester({ who }: { who: PortalQuoteForm["requester"] }) {
  const { t } = useTranslation();
  const lines = [
    [t("site.quote.company"), who.company],
    [t("site.quote.name"), who.name],
    [t("site.quote.email"), who.email],
  ].filter((l) => l[1]);
  return (
    <section className="rounded-[18px] border border-[var(--pt-line)] bg-[var(--pt-soft)] p-4">
      <dl className="grid gap-3 sm:grid-cols-3">
        {lines.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="break-words text-[0.95rem] font-semibold text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-sm text-muted-foreground">{t("portal.quote.knownHint")}</p>
    </section>
  );
}

/** Which office should answer. The first choice, already made, is to leave it to the team. */
function OfficeChoice({ offices, value, onChange }: { offices: PortalQuoteForm["offices"]; value: string; onChange: (region: string) => void }) {
  const { t } = useTranslation();
  const fr = getLang() === "fr";
  const card = (region: string, title: string, description = "") => (
    <SelectCard key={region} name="quote-office" value={region} checked={value === region} onChange={onChange} title={title} description={description} />
  );
  return (
    <fieldset>
      <legend className="field-label">{t("portal.quote.office.title")}</legend>
      <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {card("", t("portal.quote.office.team"), t("portal.quote.office.teamHint"))}
        {offices.map((o) => card(o.region, fr ? o.name_fr : o.name_en))}
      </div>
    </fieldset>
  );
}

/** The card a request was filed under — from its service; OTHER for one filed before services were structured. */
export const cardOf = (q: Pick<PortalQuoteRequest, "service">): QuoteCard => (q.service ? q.service.card : "OTHER");

function RequestsList({ list, onNew, onOpen }: { list: Load<PortalQuoteRequest[]>; onNew: () => void; onOpen: (q: PortalQuoteRequest) => void }) {
  const { t } = useTranslation();
  const lang = getLang();
  return (
    <>
      {list.error && !list.data ? <ErrorCard message={list.error} onRetry={list.reload} /> : null}
      {!list.data && !list.error ? <SkeletonCards count={3} /> : null}
      {list.data ? (
        list.data.length ? (
          <div className="pt-card pt-rows overflow-hidden">
            {list.data.map((q) => (
              <button key={q.quote_request_id} type="button" className="pt-row text-left" onClick={() => onOpen(q)}>
                <IconDisc tone={STAGE_TONE[q.stage] || "brand"}>
                  <ModeIcon mode={cardOf(q)} />
                </IconDisc>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[0.95rem] font-semibold text-foreground">
                    {q.service ? serviceName(q.service, lang) : q.service_category || t("portal.quote.unnamed")}
                  </span>
                  {q.origin_location || q.destination_location ? (
                    <RouteLine from={q.origin_location} to={q.destination_location} className="mt-0.5 text-sm text-muted-foreground" />
                  ) : q.warehouse_location ? (
                    <span className="mt-0.5 block truncate text-sm text-muted-foreground">{q.warehouse_location}</span>
                  ) : null}
                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Pill tone={STAGE_TONE[q.stage] || "mute"}>{t(stageKey(q.stage))}</Pill>
                    {q.public_ref ? (
                      <Pill plain>
                        <span className="pt-mono">{q.public_ref}</span>
                      </Pill>
                    ) : null}
                    <Pill plain>{relDayTitle(q.created_at, 6)}</Pill>
                    {q.documents ? (
                      <Pill plain>
                        <DocIcon size={13} />
                        {t("portal.quote.docCount", { count: q.documents })}
                      </Pill>
                    ) : null}
                    {q.collection_location || q.delivery_location ? (
                      <Pill plain>
                        <PinIcon size={13} />
                        {q.collection_location && q.delivery_location
                          ? t("portal.quote.route.doorToDoor")
                          : q.collection_location
                            ? t("portal.quote.route.withCollection")
                            : t("portal.quote.route.withDelivery")}
                      </Pill>
                    ) : null}
                  </span>
                </span>
                <ChevronRightIcon size={18} className="text-muted-foreground" />
              </button>
            ))}
          </div>
        ) : (
          <div className="pt-card">
            <EmptyState
              icon={<QuoteIcon size={28} />}
              title={t("portal.quote.none")}
              action={
                <button type="button" className="pt-btn pt-btn-soft" onClick={onNew}>
                  <PlusIcon size={20} />
                  {t("portal.quote.request")}
                </button>
              }
            />
          </div>
        )
      ) : null}
    </>
  );
}
