/**
 * Building Blocks: every piece the console's screens are made of, drawn with
 * invented figures, at #/building-blocks.
 *
 * It is the reference for whoever builds the next screen (the Monitoring area's
 * Status, Performance, Faults and Backups first), and the place to check a
 * change to a block at desktop and phone widths before it reaches a real page.
 * Nothing here reads the API.
 */
import { useState } from "react";
import { Archive, Database, HardDrive, Play, RotateCcw, ShieldOff, Trash2, Wrench } from "lucide-react";
import { Button, Card, PageHeader, Pill } from "@/components/ui";
import {
  ActionMenu,
  Callout,
  EmptyState,
  HealthPill,
  KeyValue,
  KpiGrid,
  KpiTile,
  Meter,
  OverallHealth,
  Segmented,
  SeverityPill,
  StackBar,
  StatusList,
  StatusRow,
  Tabs,
} from "@/components/blocks";

const WINDOWS = [
  ["hour", "Hour"],
  ["day", "Day"],
  ["week", "Week"],
  ["month", "Month"],
] as const;

const FAULTS = [
  { msg: "Error: connect ECONNREFUSED 127.0.0.1:5432", where: "Worker, job schedule", level: "error", today: 0, total: 2, people: 0, seen: "26/11/2026 07:39", fixed: true },
  { msg: "ValidationError: MAIL_AUTH_FAILED: password", where: "API, POST /mailbox/connection", level: "form", today: 3, total: 11, people: 2, seen: "03/12/2026 08:12", fixed: false },
  { msg: "TypeError: Cannot read properties of undefined (reading 'id')", where: "Browser, /finance/invoices", level: "fatal", today: 1, total: 1, people: 1, seen: "03/12/2026 09:02", fixed: false },
];

export function BuildingBlocks() {
  const [range, setRange] = useState<(typeof WINDOWS)[number][0]>("day");
  const [tab, setTab] = useState<"tiles" | "rows">("tiles");
  return (
    <>
      <PageHeader
        title="Building Blocks"
        desc="Every piece the console's screens are made of, with invented figures. Use these, not hand-made copies, so every screen reads the same."
        sub="Build 0579cca9e88d"
        actions={
          <>
            <OverallHealth down={0} />
            <Segmented label="Window" value={range} options={WINDOWS} onChange={setRange} />
          </>
        }
      />

      <KpiGrid>
        <KpiTile label="Availability" value="100%" tone="ok" caption="Target 99.90%" about="The share of minutes in the window in which the app answered." />
        <KpiTile label="Response Time" value="24" unit="ms" tone="ok" caption="Target 800 ms" />
        <KpiTile label="Failed Requests" value="0%" caption="Target 1%" />
        <KpiTile label="Open Faults" value="3" tone="bad" caption="1 new today" onOpen={() => undefined} />
      </KpiGrid>

      <Tabs
        label="Examples"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "tiles", label: "Capacity" },
          { key: "rows", label: "Checks", count: 7 },
        ]}
      />

      {tab === "tiles" ? (
        <div className="grid3" style={{ marginBottom: 16 }}>
          <Card title="Processor" actions={<HealthPill state="up" label="Normal" />}>
            <div className="kpi" style={{ border: "none", padding: 0 }}>
              <span className="value" style={{ display: "block", marginTop: 0 }}>2.29%<small>busy</small></span>
            </div>
            <p className="muted" style={{ margin: "4px 0 14px" }}>8 cores, Intel Xeon E3-12xx v2</p>
            <StackBar
              label="Processor"
              total={100}
              parts={[
                { key: "prod", label: "Production", value: 0.84, figure: "0.84%" },
                { key: "stg", label: "Staging", value: 0.59, figure: "0.59%" },
                { key: "db", label: "Database", value: 0.37, figure: "0.37%" },
                { key: "other", label: "Other", value: 0.49, figure: "0.49%", series: 6 },
              ]}
              rest={{ label: "Idle", figure: "98%" }}
            />
          </Card>
          <Card title="Memory" actions={<HealthPill state="up" label="Normal" />}>
            <div className="kpi" style={{ border: "none", padding: 0 }}>
              <span className="value" style={{ display: "block", marginTop: 0 }}>2.8 GB<small>in use</small></span>
            </div>
            <p className="muted" style={{ margin: "4px 0 14px" }}>of 17.6 GB, 14.8 GB left</p>
            <StackBar
              label="Memory"
              total={17600}
              parts={[
                { key: "prod", label: "Production", value: 493, figure: "493 MB" },
                { key: "stg", label: "Staging", value: 381, figure: "381 MB" },
                { key: "db", label: "Database", value: 314, figure: "314 MB" },
                { key: "scan", label: "Upload Scanner", value: 998, figure: "998 MB" },
                { key: "other", label: "Other", value: 613, figure: "613 MB", series: 6 },
              ]}
              rest={{ label: "Free", figure: "11.8 GB" }}
            />
          </Card>
          <Card title="Disk" actions={<HealthPill state="degraded" label="High" />}>
            <div className="kpi" style={{ border: "none", padding: 0 }}>
              <span className="value" style={{ display: "block", marginTop: 0 }}>214 GB<small>used</small></span>
            </div>
            <p className="muted" style={{ margin: "4px 0 14px" }}>of 240 GB, 26 GB left</p>
            <Meter label="Used" value={214} max={240} figure="89%" />
            <div style={{ height: 14 }} />
            <KeyValue
              items={[
                ["Full In", "About 9 days"],
                ["Growth", "2.9 GB a day"],
                ["Measured", "03/12/2026 08:42"],
              ]}
            />
          </Card>
        </div>
      ) : (
        <Card title="Checks" flush actions={<Button size="sm" variant="ghost">Show Fewer</Button>}>
          <StatusList label="Checks">
            <StatusRow state="up" name="Database" detail="Answered in 43 ms" action={<Button size="sm" variant="ghost">Open</Button>} />
            <StatusRow state="up" name="Cache and Sessions" detail="Answered in 30 ms" action={<Button size="sm" variant="ghost">Open</Button>} />
            <StatusRow state="degraded" name="Backups" detail="Last copy to Google Drive 31 hours ago" aside="Expected every 24 hours" action={<Button size="sm" variant="ghost">Open</Button>} />
            <StatusRow state="down" name="Mail Delivery" detail="Connection refused by the mail host" aside="Since 08:12" action={<Button size="sm" variant="ghost">Open</Button>} />
            <StatusRow state="unknown" name="Restore Test" detail="Not run yet" action={<Button size="sm" variant="ghost">Open</Button>} />
          </StatusList>
        </Card>
      )}

      <Card title="Faults" flush style={{ marginTop: 16 }} actions={<Pill tone="accent">3 Open</Pill>}>
        <div className="tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>Fault</th>
                <th>Severity</th>
                <th className="num">Today</th>
                <th className="num">On Record</th>
                <th className="num">People</th>
                <th>Last Seen</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {FAULTS.map((f) => (
                <tr key={f.msg} className="clk">
                  <td style={{ minWidth: 260 }}>
                    <div style={{ fontWeight: 600 }}>{f.msg}</div>
                    <div className="muted" style={{ fontSize: 13 }}>{f.where}</div>
                  </td>
                  <td><SeverityPill level={f.level} /></td>
                  <td className="num">{f.today}</td>
                  <td className="num">{f.total}</td>
                  <td className="num">{f.people}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{f.seen}</td>
                  <td>{f.fixed ? <HealthPill state="up" label="Fixed" /> : <HealthPill state="down" label="Open" />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid2" style={{ marginTop: 16 }}>
        <Card title="Callouts">
          <div className="stack" style={{ gap: 0 }}>
            <Callout tone="info">Backups go to Google Drive every night at 02:00.</Callout>
            <Callout tone="ok">Restored into a new database. The live one was not touched.</Callout>
            <Callout tone="warn">Nothing recorded since 03/12/2026 06:00.</Callout>
            <Callout tone="bad">The last backup failed: Drive refused the upload.</Callout>
          </div>
        </Card>
        <Card title="Buttons and Menus">
          <div className="row wrap" style={{ gap: 8, marginBottom: 20 }}>
            <Button variant="primary"><Play size={16} aria-hidden="true" />Run Backup</Button>
            <Button>Edit Targets</Button>
            <Button variant="ghost">Cancel</Button>
            <Button variant="danger">Delete</Button>
            <ActionMenu
              items={[
                { label: "Run Migrations", icon: Database, onSelect: () => undefined },
                { label: "Seed Sandbox Demo", icon: Wrench, onSelect: () => undefined },
                { label: "Restore From Backup", icon: RotateCcw, onSelect: () => undefined },
                { kind: "separator" },
                { label: "Suspend", icon: ShieldOff, danger: true, onSelect: () => undefined },
                { label: "Wipe Sandbox", icon: Trash2, danger: true, onSelect: () => undefined },
              ]}
            />
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <SeverityPill level="fatal" />
            <SeverityPill level="error" />
            <SeverityPill level="warning" />
            <SeverityPill level="notice" />
            <HealthPill state="up" />
            <HealthPill state="degraded" />
            <HealthPill state="down" />
            <HealthPill state="unknown" />
          </div>
        </Card>
      </div>

      <div className="grid2" style={{ marginTop: 16 }}>
        <Card title="Meters">
          <div className="stack">
            <Meter label="Storage, SmartLS Group" value={12} max={50} figure="12 of 50 GB" />
            <Meter label="Users, Acme Logistics" value={41} max={50} figure="41 of 50" />
            <Meter label="Backup Window" value={57} max={60} figure="57 of 60 min" />
          </div>
        </Card>
        <Card title="Empty State" flush>
          <EmptyState icon={Archive} title="No backups yet" action={<Button variant="primary"><HardDrive size={16} aria-hidden="true" />Run First Backup</Button>}>
            The first one runs tonight at 02:00.
          </EmptyState>
        </Card>
      </div>
    </>
  );
}
