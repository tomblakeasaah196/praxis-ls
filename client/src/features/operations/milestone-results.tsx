/**
 * Every file at once: what was promised and what was delivered, how long each stage
 * really takes, and who the time was lost to. Nothing is entered here: it fills as
 * files are delivered, and says so until then.
 */
import * as React from "react";
import { AccessLink } from "@/components/ui/access-link";
import { InfoHint } from "@/components/ui/info-hint";
import { Field, Select } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { Pill } from "@/components/ui/pill";
import { RecordCard, ResponsiveList } from "@/components/ui/responsive-list";
import { SkeletonTable } from "@/components/ui/skeleton";
import { Stat } from "@/components/ui/stat";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { dateFmt, num, todayISO } from "@/lib/format";
import { localName, tr, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useResource } from "@/lib/use-resource";
import { MilestoneAttribution } from "./milestone-attribution";
import { plusDays, stageName, workingTime } from "./milestone-words";

const PAGE = 15;
const late = (f: api.FileResult) => (f.days_late ?? 0) > 0;
const fileLink = (f: api.FileResult) => (
  <AccessLink to={`/operations/files/${encodeURIComponent(f.dossier_id)}`}>{f.ref || tr("Operations File")}</AccessLink>
);

/** On time or late, in one word and a number. */
function Result({ file: f }: { file: api.FileResult }) {
  const n = f.days_late;
  if (n === null) return <Pill tone="mute">{tr("No Date Promised")}</Pill>;
  if (n <= 0) return <Pill tone="ok">{tr("On Time")}</Pill>;
  return <Pill tone="bad">{n === 1 ? tr("Late by 1 day") : tv("Late by {{n}} days", { n: num(n) })}</Pill>;
}

const promisedText = (f: api.FileResult) => (
  <>
    {dateFmt(f.promised_on)}
    {f.first_promised_on && f.first_promised_on !== f.promised_on && (
      <span className="micro block">{tv("First {{date}}", { date: dateFmt(f.first_promised_on) })}</span>
    )}
  </>
);

export function MilestoneResults() {
  const [period, setPeriod] = React.useState("365");
  // In days; "" is everything.
  const from = period ? plusDays(todayISO(), -Number(period)) : null;
  const data = useResource(() => api.milestoneResults(from), [from]);
  const { files = [], services = [], capped } = data.data || {};

  return (
    <div className="max-w-5xl space-y-8">
      <Field label={tr("Period")} className="w-full sm:w-64">
        <Select value={period} onChange={(e) => setPeriod(e.target.value)}>
          <option value="91">{tr("Last 3 Months")}</option>
          <option value="365">{tr("Last 12 Months")}</option>
          <option value="">{tr("Since the Start")}</option>
        </Select>
      </Field>
      {data.loading && !data.data ? (
        <SkeletonTable rows={5} cols={5} />
      ) : data.error ? (
        <ErrorState message={data.error} />
      ) : !files.length && !services.length ? (
        <EmptyState title={tr("Nothing to compare yet")} hint={tr("It fills by itself as files are delivered.")} />
      ) : (
        <>
          {capped && <p className="micro">{tr("Only the 500 most recent files of this period are counted.")}</p>}
          <Promises key={period} files={files} />
          {services.length > 0 && <StageTimes services={services} />}
        </>
      )}
      <MilestoneAttribution from={from} />
    </div>
  );
}

/** One line a file, and three figures over them. */
function Promises({ files }: { files: api.FileResult[] }) {
  const [page, setPage] = React.useState(0);
  const promised = files.filter((f) => f.days_late !== null);
  const missed = promised.filter(late);
  const moved = promised.filter((f) => f.first_promised_on && f.first_promised_on !== f.promised_on);
  const days = missed.length ? Math.round(missed.reduce((sum, f) => sum + (f.days_late || 0), 0) / missed.length) : 0;
  const rows = files.slice(page * PAGE, (page + 1) * PAGE);
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-1.5">
        <h3 className="font-semibold">{tr("Promised and Delivered")}</h3>
        <InfoHint label={tr("About promised and delivered")}>
          {tr("The date promised to the client beside the day the file was delivered. A file past its date is late even before it is delivered. A date that was only estimated is not a promise, so it is never late. The average delay counts the late files only.")}
        </InfoHint>
      </div>
      {promised.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Stat
            label={tr("On Time")}
            value={tv("{{n}} %", { n: num(Math.round((100 * (promised.length - missed.length)) / promised.length)) })}
            hint={tv("{{on}} of {{all}} promises kept", { on: num(promised.length - missed.length), all: num(promised.length) })}
          />
          <Stat label={tr("Average Delay")} value={!days ? tr("None") : days === 1 ? tr("1 day") : tv("{{n}} days", { n: num(days) })} />
          <Stat label={tr("Promises Moved")} value={num(moved.length)} />
        </div>
      )}
      {files.length === 0 ? (
        <EmptyState title={tr("No file delivered yet")} />
      ) : (
        <ResponsiveList
          items={rows}
          renderItem={(f) => (
            <RecordCard
              title={fileLink(f)}
              subtitle={f.client_name}
              pills={<Result file={f} />}
              meta={[
                [tr("Service"), localName(f.service_en, f.service_fr)],
                [tr("Promised"), f.promised_on && promisedText(f)],
                [tr("Delivered"), f.delivered_on ? dateFmt(f.delivered_on) : tr("Not yet")],
              ]}
            />
          )}
        >
          <Table>
            <THead>
              <TR>
                <TH>{tr("Operations File")}</TH>
                <TH>{tr("Client")}</TH>
                <TH>{tr("Service")}</TH>
                <TH>{tr("Promised")}</TH>
                <TH>{tr("Delivered")}</TH>
                <TH>{tr("Result")}</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((f) => (
                <TR key={f.dossier_id}>
                  <TD>{fileLink(f)}</TD>
                  <TD>{f.client_name || "—"}</TD>
                  <TD className="micro">{localName(f.service_en, f.service_fr) || "—"}</TD>
                  <TD className="num">{f.promised_on ? promisedText(f) : "—"}</TD>
                  <TD className="num">{f.delivered_on ? dateFmt(f.delivered_on) : tr("Not yet")}</TD>
                  <TD>
                    <Result file={f} />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </ResponsiveList>
      )}
      <Pagination page={page} pageSize={PAGE} total={files.length} onPageChange={setPage} />
    </section>
  );
}

/** How long each stage of a service takes, beside the time its share gives it. */
function StageTimes({ services }: { services: api.ServiceTimes[] }) {
  const count = (s: api.ServiceTimes) => Math.max(...s.stages.map((r) => r.files));
  const byUse = [...services].sort((a, b) => count(b) - count(a));
  const [picked, setPicked] = React.useState("");
  const service = byUse.find((s) => s.service_type_id === picked) || byUse[0];
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <h3 className="font-semibold">{tr("Time Each Stage Takes")}</h3>
          <InfoHint label={tr("About the time each stage takes")}>
            {tr("Working time, counted from the moment the stage before was completed. Complete a stage the day it happens, or its time is counted in the next one.")}
          </InfoHint>
        </div>
        <Select className="w-full sm:w-64" aria-label={tr("Service Type")} value={service.service_type_id} onChange={(e) => setPicked(e.target.value)}>
          {byUse.map((s) => (
            <option key={s.service_type_id} value={s.service_type_id}>
              {localName(s.service_en, s.service_fr) || tr("Unnamed service")}
            </option>
          ))}
        </Select>
      </div>
      <Table>
        <THead>
          <TR>
            <TH>{tr("Stage")}</TH>
            <TH className="text-right">{tr("Files")}</TH>
            <TH className="text-right">{tr("Planned")}</TH>
            <TH className="text-right">{tr("Average Time")}</TH>
          </TR>
        </THead>
        <TBody>
          {service.stages.map((s) => (
            <TR key={s.code}>
              <TD>{stageName(s)}</TD>
              <TD className="num text-right">{num(s.files)}</TD>
              <TD className="num text-right">{s.planned_hours === null ? "—" : workingTime(s.planned_hours)}</TD>
              <TD className="num text-right">{workingTime(s.took_hours)}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </section>
  );
}
