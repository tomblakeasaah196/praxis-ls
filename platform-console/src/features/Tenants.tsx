import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Building2, ChevronRight, Plus, Search } from "lucide-react";
import { platform } from "@/lib/api";
import type { Plan, TenantListRow } from "@/lib/types";
import { useAsync } from "@/lib/useAsync";
import { fmtDate, initials, titleCase } from "@/lib/format";
import { Button, Card, Empty, Field, Loading, Modal, PageHeader, Pill, StatusPill } from "@/components/ui";
import { Select } from "@/components/ui/select";
import { EmptyState } from "@/components/blocks";
import { useIsPhone } from "@/components/Shell";
import { useToast } from "@/components/Toast";

export function Tenants() {
  const nav = useNavigate();
  const phone = useIsPhone();
  const { data, loading, error, reload } = useAsync<TenantListRow[]>(() => platform.tenants() as Promise<TenantListRow[]>);
  const [q, setQ] = useState("");
  const [showProvision, setShowProvision] = useState(false);

  const rows = useMemo(() => data || [], [data]);
  const shown = useMemo(() => {
    const f = q.trim().toLowerCase();
    if (!f) return rows;
    return rows.filter((r) => [r.display_name, r.slug, r.subdomain, r.plan].some((x) => String(x || "").toLowerCase().includes(f)));
  }, [rows, q]);
  const open = (slug: string) => nav("/tenants/" + slug);

  return (
    <>
      <PageHeader
        title="Organisations"
        desc="Every organisation on Praxis LS: its plan, its status and its sandbox."
        sub={rows.length ? `${rows.length} on the platform` : undefined}
        actions={
          <Button variant="primary" onClick={() => setShowProvision(true)}>
            <Plus size={18} aria-hidden="true" />
            New Organisation
          </Button>
        }
      />
      {loading ? (
        <Loading />
      ) : error ? (
        <Empty title="Organisations not loaded">{error.message}</Empty>
      ) : rows.length === 0 ? (
        <Card flush>
          <EmptyState icon={Building2} title="No organisations yet" action={<Button variant="primary" onClick={() => setShowProvision(true)}>New Organisation</Button>}>
            Set up the first one to give it its own workspace.
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="toolbar">
            <div className="searchbox">
              <Search size={18} aria-hidden="true" />
              <input type="search" aria-label="Search organisations" placeholder="Name, slug or address" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <span className="muted">{shown.length === rows.length ? `${rows.length} organisations` : `${shown.length} of ${rows.length}`}</span>
          </div>
          {phone ? (
            <div className="stack" style={{ gap: 10 }}>
              {shown.map((r) => (
                <button key={r.slug} type="button" className="card org-card" onClick={() => open(r.slug)}>
                  <span className="avatar lg" aria-hidden="true">{initials(r.display_name, r.slug)}</span>
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <b>{r.display_name || r.slug}</b>
                    <span className="muted">{r.subdomain || r.slug}</span>
                    <span className="row wrap" style={{ gap: 6, marginTop: 8 }}>
                      <StatusPill status={r.status} isLive={r.is_live} />
                      {r.plan && <Pill tone="mute">{titleCase(r.plan)}</Pill>}
                    </span>
                  </span>
                  <ChevronRight size={18} className="muted" aria-hidden="true" />
                </button>
              ))}
              {shown.length === 0 && <p className="muted">No organisation matches.</p>}
            </div>
          ) : (
            <div className="tbl-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Organisation</th><th>Address</th><th>Plan</th><th>Status</th><th>Capacity</th><th>Sandbox Wipe</th><th className="num">Overrides</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.slug} className="clk" onClick={() => open(r.slug)}>
                      <td>
                        <Link to={"/tenants/" + r.slug} className="row" style={{ gap: 12, color: "inherit", textDecoration: "none" }} onClick={(e) => e.stopPropagation()}>
                          <span className="avatar" aria-hidden="true">{initials(r.display_name, r.slug)}</span>
                          <span>
                            <span style={{ display: "block", fontWeight: 600 }}>{r.display_name || r.slug}</span>
                            <span className="muted" style={{ fontSize: 13 }}>{r.slug}</span>
                          </span>
                        </Link>
                      </td>
                      <td className="dim">{r.subdomain || "None"}</td>
                      <td>{r.plan ? <Pill tone="mute">{titleCase(r.plan)}</Pill> : <span className="muted">None</span>}</td>
                      <td><StatusPill status={r.status} isLive={r.is_live} /></td>
                      <td>{r.capacity_tier ? <code className="tag">{r.capacity_tier}</code> : <span className="muted">None</span>}</td>
                      <td className="dim">
                        {r.sandbox_wipe_days ? <>Every {r.sandbox_wipe_days} days</> : "Manual"}
                        <div className="muted" style={{ fontSize: 12.5 }}>
                          {r.last_sandbox_wipe_at ? "Last " + fmtDate(r.last_sandbox_wipe_at) : "Never wiped"}
                        </div>
                      </td>
                      <td className="num dim">{r.overrides || 0}</td>
                    </tr>
                  ))}
                  {shown.length === 0 && (
                    <tr><td colSpan={7} className="empty">No organisation matches.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {showProvision && (
        <ProvisionModal
          onClose={() => setShowProvision(false)}
          onDone={(slug) => { setShowProvision(false); reload(); nav("/tenants/" + slug); }}
        />
      )}
    </>
  );
}

function ProvisionModal({ onClose, onDone }: { onClose: () => void; onDone: (slug: string) => void }) {
  const { toast } = useToast();
  const { data: plans } = useAsync<Plan[]>(() => platform.plans() as Promise<Plan[]>);
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [plan, setPlan] = useState("full");
  const [subdomain, setSubdomain] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setErr(null);
    const body: { slug: string; name: string; plan?: string; subdomain?: string } = { slug: slug.trim(), name: name.trim(), plan };
    if (subdomain.trim()) body.subdomain = subdomain.trim();
    try {
      await platform.provision(body);
      toast("Organisation '" + body.slug + "' provisioned");
      onDone(body.slug);
    } catch (e) {
      const anyE = e as { message?: string; fields?: Record<string, string[]> };
      let msg = anyE.message || "Provision failed";
      if (anyE.fields) msg += " — " + Object.entries(anyE.fields).map(([k, v]) => `${k}: ${(v as string[]).join(", ")}`).join("; ");
      setErr(msg);
      setBusy(false);
    }
  }

  return (
    <Modal
      title="New Organisation"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={busy} disabled={!slug || !name}>Create Organisation</Button>

        </>
      }
    >
      <div className="stack" style={{ gap: 13 }}>
        <Field label="Slug" hint="lowercase letters/digits/underscore, starts with a letter; becomes the schema & subdomain.">
          <input placeholder="acme" value={slug} onChange={(e) => setSlug(e.target.value)} />
        </Field>
        <Field label="Display name">
          <input placeholder="Acme Logistics SARL" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Plan">
          <Select value={plan} onChange={(e) => setPlan(e.target.value)}>
            {(plans && plans.length ? plans.map((p) => p.code) : ["full"]).map((code) => (
              <option key={code} value={code}>{code}</option>
            ))}
          </Select>
        </Field>
        <Field label="Subdomain (optional)">
          <input placeholder="acme.praxisls.com" value={subdomain} onChange={(e) => setSubdomain(e.target.value)} />
        </Field>
        {err && <div className="pill bad">{err}</div>}
      </div>
    </Modal>
  );
}
