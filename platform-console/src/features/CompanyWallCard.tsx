/**
 * Keep Companies Apart (ACC-09, doc/COMPANY_WALL.md): one switch for one
 * organisation that holds several companies.
 *
 * Whoever turns it sees first who would be on each side, by name. While
 * somebody has no company, or the rule could not hold, it stays off and the
 * card says what to put right. The server refuses for the same reasons.
 */
import { useId, useState } from "react";
import { platform, type ApiError } from "@/lib/api";
import type { CompanyWall, WallPerson } from "@/lib/types";
import { useAsync } from "@/lib/useAsync";
import { Button, Card, ConfirmModal, Empty, Loading } from "@/components/ui";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/Toast";

const shown = (p: WallPerson) => [p.name, p.ceo && "CEO, sees both", !p.signs_in && "no login"].filter(Boolean).join(" · ");

function Side({ name, people }: { name: string; people: WallPerson[] }) {
  return (
    <section style={{ minWidth: 0 }}>
      <h4 style={{ margin: "0 0 6px" }}>{name} <span className="muted">({people.length})</span></h4>
      {people.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nobody yet</p> : (
        <ul style={{ margin: 0, paddingLeft: 18, maxHeight: 220, overflowY: "auto" }}>
          {people.map((p, i) => <li key={`${p.name}-${i}`} style={{ overflowWrap: "anywhere" }}>{shown(p)}</li>)}
        </ul>
      )}
    </section>
  );
}

const Sides = ({ wall }: { wall: CompanyWall }) => (
  <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
    {wall.companies.map((c, i) => <Side key={`${c.name}-${i}`} {...c} />)}
    {wall.no_company.length > 0 && <Side name="No company" people={wall.no_company} />}
  </div>
);

/** Not refused: a department with people of one company in it is kept with that company. */
function OpenDepartments({ departments }: { departments: CompanyWall["departments"] }) {
  if (!departments.length) return null;
  const counted = (c: string[]) => (c.length === 1 ? `counts as ${c[0]}` : c.length ? "people of both, so both see its name" : "nobody in it yet");
  return (
    <section>
      <h4 style={{ margin: "0 0 6px" }}>Departments with no company <span className="muted">({departments.length})</span></h4>
      <p className="muted" style={{ margin: "0 0 6px" }}>Each counts as the company of the people in it. To be sure, give each one its company in the organisation&rsquo;s chart.</p>
      <ul style={{ margin: 0, paddingLeft: 18, maxHeight: 220, overflowY: "auto" }}>
        {departments.map((d, i) => <li key={`${d.name}-${i}`} style={{ overflowWrap: "anywhere" }}>{`${d.name} · ${counted(d.companies)}`}</li>)}
      </ul>
    </section>
  );
}

export function CompanyWallCard({ slug, onSaved }: { slug: string; onSaved: () => void }) {
  const { toast, fail } = useToast();
  const labelId = useId();
  const state = useAsync<CompanyWall>(() => platform.companyWall(slug), [slug]);
  const [asking, setAsking] = useState<"on" | "off" | null>(null);
  const wall = state.data;

  const turn = async (to: "on" | "off") => {
    try {
      await platform.setFeature(slug, "company_wall", to);
      toast(to === "on" ? "The companies are now kept apart" : "Everybody sees everybody again");
    } catch (e) {
      fail(e);
    }
    state.reload();
    onSaved();
  };

  // The names on each side are for whoever may turn the switch.
  if ((state.error as ApiError | null)?.status === 403) return null;
  // One company and never turned on: there is nothing to keep apart.
  if (wall && !wall.on && wall.whole && wall.companies.length < 2) return null;

  return (
    <Card
      title="Keep Companies Apart"
      about="With this on, the people of one company cannot see the people of another in this organisation: their names, pay, clock-ins, chats and everything else about them. Whoever holds the CEO role sees both. It covers Live and Test, and takes effect at once."
    >
      {state.loading && !wall ? <Loading /> : state.error || !wall ? (
        <Empty title="Not loaded" action={<Button size="sm" onClick={state.reload}>Try Again</Button>}>{state.error?.message}</Empty>
      ) : (
        <div style={{ display: "grid", gap: 16 }}>
          <label className={`switch-row${!wall.on && wall.problems.length ? " is-inert" : ""}`} style={{ paddingInline: 0 }}>
            <span id={labelId}>{wall.on ? "On: each company sees only its own people" : "Off: everybody sees everybody"}</span>
            <Switch checked={wall.on} disabled={!wall.on && wall.problems.length > 0} aria-labelledby={labelId}
              onChange={(next) => setAsking(next ? "on" : "off")} />
          </label>
          {!wall.whole && (
            <div role="alert" className="row" style={{ gap: 12, flexWrap: "wrap" }}>
              <span>The last change did not reach every part of the database.</span>
              <Button size="sm" variant="primary" onClick={() => void turn(wall.on ? "on" : "off")}>Finish It</Button>
            </div>
          )}
          {wall.problems.length > 0 && (
            <div role="status">
              <b>{wall.on ? "Put this right:" : "Before it can be turned on:"}</b>
              <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{wall.problems.map((p) => <li key={p.code}>{p.message}</li>)}</ul>
            </div>
          )}
          <Sides wall={wall} />
          <OpenDepartments departments={wall.departments} />
        </div>
      )}
      {asking && wall && (
        <ConfirmModal
          title={asking === "on" ? "Keep the companies apart?" : "Let everybody see everybody?"}
          confirmLabel={asking === "on" ? "Keep Apart" : "Turn Off"}
          danger={asking === "off"}
          onClose={() => setAsking(null)}
          onConfirm={() => turn(asking)}
          body={asking === "on" ? (
            <>
              <p style={{ margin: "0 0 14px" }}>From this moment each person below sees only their own company and the CEOs. A name from the other company on a shared record is replaced by the company&rsquo;s name.</p>
              <Sides wall={wall} />
            </>
          ) : "The people of every company in this organisation see each other again at once: names, chats and, for those with the right, staff records and pay."}
        />
      )}
    </Card>
  );
}
