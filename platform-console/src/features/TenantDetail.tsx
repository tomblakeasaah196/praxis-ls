import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Database, FlaskConical, PlayCircle, Rocket, ShieldOff, Trash2, UserPlus } from "lucide-react";
import { platform } from "@/lib/api";
import type { AuditRow, DomainDnsRow, FeatureRow, Plan, TenantDatabase, TenantDetail as TDetail } from "@/lib/types";
import { useAsync, type AsyncState } from "@/lib/useAsync";
import { fmtDateTime, humanizeAction, initials, titleCase } from "@/lib/format";
import { Button, Card, ConfirmModal, Empty, Field, Loading, Modal, Pill, SourcePill, StatusPill } from "@/components/ui";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/Toast";
import { PasswordField } from "@/components/PasswordField";
import { passwordNeeds } from "@/lib/password";
import { ActionMenu, Tabs, type MenuItem } from "@/components/blocks";
import { LanguagesCard } from "./TenantLanguages";
import { CompanyWallCard } from "./CompanyWallCard";


const CAP_TIERS = ["S", "M", "L", "XL"];

type ConfirmSpec = { title: string; body: ReactNode; confirmLabel: string; danger?: boolean; action: () => Promise<unknown> };

type DetailTab = "overview" | "domains" | "features" | "activity";
const DETAIL_TABS: ReadonlyArray<{ key: DetailTab; label: string }> = [
  { key: "overview", label: "Overview" },
  { key: "domains", label: "Domains" },
  { key: "features", label: "Features" },
  { key: "activity", label: "Activity" },
];

/**
 * One organisation (owner, 3 Dec 2026): a header that says who it is and what
 * state it is in, ONE main button, everything else behind Actions with the
 * destructive ones last and in red, and the record split into tabs instead of
 * one long page. The tab is in the address (?tab=) so a link can open it.
 */
export function TenantDetail() {
  const { slug = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (DETAIL_TABS.find((t) => t.key === params.get("tab"))?.key ?? "overview") as DetailTab;
  const setTab = (t: DetailTab) => setParams(t === "overview" ? {} : { tab: t }, { replace: true });
  const { toast, fail } = useToast();
  const tenant = useAsync<TDetail>(() => platform.tenant(slug) as Promise<TDetail>, [slug]);
  const features = useAsync<FeatureRow[]>(() => platform.features(slug) as Promise<FeatureRow[]>, [slug]);
  const audit = useAsync<AuditRow[]>(() => platform.audit({ tenant: slug, limit: 25 }) as Promise<AuditRow[]>, [slug]);
  const plans = useAsync<Plan[]>(() => platform.plans() as Promise<Plan[]>, []);
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [showAdmin, setShowAdmin] = useState(false);

  const reloadAll = () => { tenant.reload(); features.reload(); audit.reload(); };

  if (tenant.loading) return <Loading />;
  if (tenant.error || !tenant.data) return <Empty title="Organisation not loaded">{tenant.error?.message}</Empty>;

  const t = tenant.data;
  const db: TenantDatabase = t.database || {};
  const live = !!t.is_live;
  const status = String(t.status || "").toUpperCase();
  const primaryHost = (t.subdomains || []).find((s) => s.is_primary)?.host || (t.subdomains || [])[0]?.host;

  const run = (spec: ConfirmSpec) => setConfirm(spec);

  const goLive = () => run({
    title: `Take ${t.display_name || t.slug} live?`, confirmLabel: "Go Live",
    body: <>Marks the organisation Live and <b>hides its Test and Live switch</b>. The console can restore it later.</>,
    action: () => platform.goLive(slug).then(() => { toast("Organisation is now live"); reloadAll(); }),
  });

  const actions: MenuItem[] = [
    ...(live ? [] : [{ label: "Create Admin", icon: UserPlus, onSelect: () => setShowAdmin(true) }]),
    {
      label: "Run Migrations", icon: Database, onSelect: () => run({
        title: `Run migrations for ${t.display_name || t.slug}?`, confirmLabel: "Run Migrations",
        body: <>Applies any pending database migrations to <code className="tag">{db.db_name || t.slug}</code>.</>,
        action: () => platform.migrate(slug).then(() => { toast("Migrations applied"); reloadAll(); }),
      }),
    },
    {
      label: "Seed Sandbox Demo", icon: FlaskConical, onSelect: () => run({
        title: `Load the demo data into the sandbox?`, confirmLabel: "Seed Sandbox",
        body: <>Loads the <b>demo business data</b> (employees, clients, operations files, invoices, containers) into the <b>sandbox</b>. Live data is untouched. Safe to run again.</>,
        action: () => platform.seedSandboxDemo(slug).then(() => { toast("Sandbox demo seeded"); reloadAll(); }),
      }),
    },
    ...(status === "SUSPENDED"
      ? [{
          label: "Resume", icon: PlayCircle, onSelect: () => run({
            title: `Resume ${t.display_name || t.slug}?`, confirmLabel: "Resume",
            body: <>Gives this organisation&rsquo;s users their access back. Its status returns to Live.</>,
            action: () => platform.resume(slug).then(() => { toast("Organisation resumed"); reloadAll(); }),
          }),
        }]
      : []),
    { kind: "separator" },
    ...(status === "SUSPENDED"
      ? []
      : [{
          label: "Suspend", icon: ShieldOff, danger: true, onSelect: () => run({
            title: `Suspend ${t.display_name || t.slug}?`, danger: true, confirmLabel: "Suspend",
            body: <>Blocks <b>all</b> access for this organisation&rsquo;s users until it is resumed.</>,
            action: () => platform.suspend(slug).then(() => { toast("Organisation suspended"); reloadAll(); }),
          }),
        }]),
    {
      label: "Wipe Sandbox", icon: Trash2, danger: true, onSelect: () => run({
        title: `Wipe the sandbox of ${t.display_name || t.slug}?`, danger: true, confirmLabel: "Wipe Sandbox",
        // The old wording said "truncates … and re-seeds baseline reference
        // data", which reads like a tidy-up. It is a DROP SCHEMA CASCADE:
        // every row anyone put in the sandbox is destroyed and not
        // recoverable from the nightly dump if it was created after 01:00
        // UTC. Say so before the button, not in an incident review after.
        body: <>
          <b>Destroys everything in the sandbox</b>: every record anyone has created or imported in Test mode. It is
          rebuilt empty from the migrations and baseline data.
          <br /><br />Live data is untouched. This cannot be undone, and sandbox work created since last night&rsquo;s
          backup cannot be recovered. The wipe is recorded in the audit trail against your account.
        </>,
        action: () => platform.wipeSandbox(slug).then((r) => {
          const res = r as { audited?: boolean } | null;
          toast(res && res.audited === false
            ? "Sandbox wiped, but the audit row FAILED to write. Check the server logs"
            : "Sandbox wiped (recorded in the audit trail)",
            res && res.audited === false ? "bad" : "ok");
          reloadAll();
        }),
      }),
    },
  ];

  const featureCount = (features.data || []).filter((f) => f.state === "on").length;

  return (
    <>
      <Link to="/tenants" className="backlink">
        <ArrowLeft size={16} aria-hidden="true" />
        Organisations
      </Link>

      <div className="recordhd">
        <span className="avatar lg" aria-hidden="true">{initials(t.display_name, t.slug)}</span>
        <div className="who">
          <h1>{t.display_name || t.slug}</h1>
          <div className="meta">
            <StatusPill status={t.status} isLive={live} />
            {t.plan_code && <Pill tone="accent">{titleCase(t.plan_code)} Plan</Pill>}
            <span>{primaryHost || t.slug}</span>
          </div>
        </div>
        <div className="actions">
          {live ? (
            <Button variant="primary" onClick={() => setShowAdmin(true)}>
              <UserPlus size={18} aria-hidden="true" />
              Create Admin
            </Button>
          ) : (
            <Button variant="primary" onClick={goLive}>
              <Rocket size={18} aria-hidden="true" />
              Go Live
            </Button>
          )}
          <ActionMenu items={actions} />
        </div>
      </div>

      <div style={{ marginTop: 20 }}>
        <Tabs
          label="Organisation"
          value={tab}
          onChange={setTab}
          tabs={DETAIL_TABS.map((d) => ({
            ...d,
            count: d.key === "domains" ? (t.subdomains || []).length : d.key === "features" && features.data ? featureCount : undefined,
          }))}
        />
      </div>

      {tab === "overview" && (
        <div className="grid-auto">
          <PlanCard slug={slug} t={t} plans={plans.data || []} onSaved={reloadAll} />
          <CapacityCard slug={slug} db={db} onSaved={reloadAll} />
          <SandboxCard slug={slug} t={t} onSaved={reloadAll} />
          <LanguagesCard key={slug} slug={slug} onSaved={audit.reload} />
        </div>
      )}
      {tab === "domains" && <DomainsCard slug={slug} t={t} onSaved={reloadAll} />}
      {tab === "features" && (
        <div className="stack">
          <CompanyWallCard key={slug} slug={slug} onSaved={() => { features.reload(); audit.reload(); }} />
          <FeaturesCard slug={slug} state={features} />
        </div>
      )}
      {tab === "activity" && <AuditCard state={audit} />}

      {confirm && (
        <ConfirmModal
          title={confirm.title}
          body={confirm.body}
          confirmLabel={confirm.confirmLabel}
          danger={confirm.danger}
          onClose={() => setConfirm(null)}
          onConfirm={() => confirm.action().catch(fail)}
        />
      )}

      {showAdmin && <CreateAdminModal slug={slug} onClose={() => setShowAdmin(false)} onDone={() => { setShowAdmin(false); reloadAll(); }} />}
    </>
  );
}

function CreateAdminModal({ slug, onClose, onDone }: { slug: string; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("CEO");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      await platform.createAdmin(slug, { email: email.trim(), name: name.trim() || undefined, password, role });
      toast(`Admin ${email.trim()} created`);
      onDone();
    } catch (e) {
      const anyE = e as { message?: string; fields?: Record<string, string[]> };
      let msg = anyE.message || "Create admin failed";
      if (anyE.fields) msg += " — " + Object.entries(anyE.fields).map(([k, v]) => `${k}: ${(v as string[]).join(", ")}`).join("; ");
      setErr(msg);
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Create organisation admin"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={busy} disabled={!email || passwordNeeds(password).length > 0}>Create admin</Button>
        </>
      }
    >
      <div className="stack" style={{ gap: 13 }}>
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>
          Bootstraps a login for <code className="tag">{slug}</code> (live schema). Default role CEO bypasses RBAC so this first user can grant access to everyone else.
        </p>
        <Field label="Email"><input type="email" placeholder="admin@acme.cm" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Full name (optional)"><input placeholder="Jane Doe" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <PasswordField label="Password" value={password} onChange={setPassword} />
        <Field label="Role"><input value={role} onChange={(e) => setRole(e.target.value)} /></Field>
        {err && <div className="pill bad">{err}</div>}
      </div>
    </Modal>
  );
}

function PlanCard({ slug, t, plans, onSaved }: { slug: string; t: TDetail; plans: Plan[]; onSaved: () => void }) {
  const { toast, fail } = useToast();
  const current = String(t.plan_code || "");
  const [plan, setPlan] = useState(current);
  const [busy, setBusy] = useState(false);
  const options = plans.length ? plans.map((p) => p.code) : current ? [current] : [];
  const save = () => {
    if (!plan || plan === current) return;
    setBusy(true);
    platform.setPlan(slug, plan)
      .then(() => { toast("Plan changed to " + plan); onSaved(); })
      .catch(fail).finally(() => setBusy(false));
  };
  return (
    <Card title="Plan">
      <dl className="kv">
        <dt>Current</dt><dd>{current ? <Pill tone="mute">{current}</Pill> : "—"}</dd>
        <dt>Change to</dt>
        <dd className="row wrap" style={{ gap: 8 }}>
          <Select aria-label="New Plan" value={plan} onChange={(e) => setPlan(e.target.value)} style={{ width: "auto" }}>
            {options.map((code) => <option key={code} value={code}>{code}</option>)}
          </Select>
          <Button size="sm" onClick={save} loading={busy} disabled={!plan || plan === current}>Change</Button>
        </dd>
      </dl>
      <p className="muted" style={{ margin: "10px 4px 0", fontSize: 12 }}>
        Re-projects the plan’s included features. Overrides set for this organisation are kept.
      </p>
    </Card>
  );
}

function CapacityCard({ slug, db, onSaved }: { slug: string; db: TenantDatabase; onSaved: () => void }) {
  const { toast, fail } = useToast();
  const [tier, setTier] = useState(String(db.capacity_tier || "S"));
  const [busy, setBusy] = useState(false);
  const save = () => {
    setBusy(true);
    platform.setCapacity(slug, tier).then(() => { toast("Capacity set to " + tier); onSaved(); }).catch(fail).finally(() => setBusy(false));
  };
  return (
    <Card title="Database and Capacity">
      <dl className="kv">
        <dt>DB name</dt><dd className="mono">{String(db.db_name || "—")}</dd>
        <dt>Region</dt><dd>{String(db.region || "—")}</dd>
        <dt>Owned by</dt><dd>{db.tenant_owned ? "Organisation" : "Praxis"}</dd>
        <dt>Capacity tier</dt>
        <dd className="row wrap" style={{ gap: 8 }}>
          <Select aria-label="Capacity Tier" value={tier} onChange={(e) => setTier(e.target.value)} style={{ width: "auto" }}>
            {CAP_TIERS.map((x) => <option key={x}>{x}</option>)}
          </Select>
          <Button size="sm" onClick={save} loading={busy}>Set</Button>
        </dd>
      </dl>
    </Card>
  );
}

/**
 * The tenant's hosts, and what each one serves.
 *
 * A tenant has two stranger-facing addresses. The workspace subdomain
 * (`smartls.praxisls.com`) is where their staff sign in, and where their public
 * site also lives — under /public — until they bring a domain of their own. That
 * domain (`smartls.cm`) is the second, and on it the staff workspace must not be
 * served at all: it is an address their clients visit, and a staff sign-in has
 * no business answering there.
 *
 * That is what `surface` records, per host, and why this card is editable rather
 * than the read-only list it replaced. Before it existed the only way to give a
 * client their own domain was an environment variable on the server — which took
 * a deploy, held exactly one value for the whole platform, and therefore worked
 * for exactly one tenant.
 *
 * What this card does NOT do is DNS or certificates. Marking a host 'public'
 * tells this application what to serve there; the domain still has to point at
 * the server and carry its own certificate, because the *.praxisls.com wildcard
 * covers one label of that domain and nothing of any other.
 */
/**
 * The prefix one host serves the marketing site at.
 *
 * Editable in place rather than behind a modal, because it is one short word and
 * the row it belongs to is the context — a dialog would hide which host it
 * applies to. Saves on blur or Enter, and only when the value actually changed:
 * a click into the field and back out should not write an audit row.
 *
 * Refusals come from the server, which owns the list of prefixes the workspace
 * already answers. Repeating it here would be a second copy, and the one that
 * silently falls behind when a new ERP section is added.
 */
function BaseCell({
  slug, host, value, onSaved,
}: { slug: string; host: string; value: string; onSaved: () => void }) {
  const { toast, fail } = useToast();
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);

  const save = () => {
    const next = draft.trim().toLowerCase();
    if (!next || next === value) { setDraft(value); return; }
    setBusy(true);
    platform.setDomainBase(slug, host, next)
      .then(() => { toast(`${host} serves its site at ${next.startsWith("/") ? next : "/" + next}`); onSaved(); })
      .catch((e) => { setDraft(value); fail(e); })
      .finally(() => setBusy(false));
  };

  return (
    <input
      className="mono"
      style={{ width: 110 }}
      value={draft}
      disabled={busy}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        // Escape abandons the edit — the only way back to the stored value once
        // you have typed over it, since there is no cancel button on a bare input.
        if (e.key === "Escape") { setDraft(value); (e.target as HTMLInputElement).blur(); }
      }}
      aria-label={`Path prefix for ${host}`}
    />
  );
}

function DomainsCard({ slug, t, onSaved }: { slug: string; t: TDetail; onSaved: () => void }) {
  const { toast, fail } = useToast();
  const [host, setHost] = useState("");
  const [surface, setSurface] = useState<"public" | "erp">("public");
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const rows = t.subdomains || [];
  // The last host has nowhere else for the tenant to live; the server refuses it
  // too, but a button that can only fail should not be offered.
  const canRemove = rows.length > 1;

  /**
   * Registering a domain does not make it resolve — that half is at the client's
   * registrar, and it is the step most likely to be half-done. Without this the
   * only instrument was loading the site and reading a TLS error, which cannot
   * tell "not pointed yet" from "pointed at the old host".
   *
   * Loaded on open and re-runnable from the button: nothing is stored, so the
   * answer is always as fresh as the lookup.
   */
  const [dns, setDns] = useState<Record<string, DomainDnsRow>>({});
  const [checking, setChecking] = useState(false);
  const checkDns = useCallback(() => {
    setChecking(true);
    platform.domainDns(slug)
      .then((list) => setDns(Object.fromEntries((list || []).map((r) => [r.host, r]))))
      .catch(() => setDns({}))   // a failed check is not a reason to break the card
      .finally(() => setChecking(false));
  }, [slug]);
  useEffect(() => { checkDns(); }, [checkDns, rows.length]);

  const add = () => {
    const h = host.trim().toLowerCase();
    if (!h) { toast("Enter the hostname the client will use", "bad"); return; }
    setBusy("add");
    platform.addDomain(slug, h, surface)
      .then(() => {
        toast(
          surface === "public"
            ? `${h} added: it serves the public site, not the workspace`
            : `${h} added: it serves the workspace`,
        );
        setHost("");
        onSaved();
      })
      .catch(fail)
      .finally(() => setBusy(null));
  };

  const flip = (h: string, next: "public" | "erp") => {
    setBusy(h);
    platform.setDomainSurface(slug, h, next)
      .then(() => { toast(`${h} now serves the ${next === "public" ? "public site" : "workspace"}`); onSaved(); })
      .catch(fail)
      .finally(() => setBusy(null));
  };

  const DNS_PILL: Record<DomainDnsRow["state"], { tone: "ok" | "warn" | "bad" | "mute"; label: string }> = {
    ok: { tone: "ok", label: "DNS OK" },
    proxied: { tone: "ok", label: "DNS OK Through Cloudflare" },
    wrong_target: { tone: "bad", label: "Points elsewhere" },
    unresolved: { tone: "warn", label: "Awaiting DNS" },
    unconfigured: { tone: "mute", label: "No ingress IP set" },
  };

  return (
    <Card
      title="Domains"
      actions={
        <Button onClick={checkDns} disabled={checking}>
          {checking ? "Checking…" : "Check DNS"}
        </Button>
      }
    >
      <div style={{ margin: "-16px -16px 0" }}>
        <table>
          <thead>
            <tr><th>Host</th><th>DNS</th><th>Serves</th><th>Site lives at</th><th>Primary</th><th /></tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={6}><span className="muted">No hosts registered.</span></td></tr>
            )}
            {rows.map((sd, i) => {
              const isPublic = sd.surface === "public";
              return (
                <tr key={i}>
                  <td className="mono">{sd.host}</td>
                  <td>
                    {(() => {
                      const d = dns[sd.host];
                      if (!d) return <span className="muted">—</span>;
                      const p = DNS_PILL[d.state];
                      // The records actually found, on hover: "points elsewhere"
                      // is only actionable if you can see WHERE.
                      const title =
                        d.state === "unconfigured"
                          ? "Set PUBLIC_INGRESS_IP so this can be checked"
                          : d.state === "proxied"
                          ? `proxied by Cloudflare · found ${d.resolved.join(", ")}`
                          : `expected ${d.expected || "nothing"} · found ${d.resolved.join(", ") || "nothing"}`;
                      return <span title={title}><Pill tone={p.tone}>{p.label}</Pill></span>;
                    })()}
                  </td>
                  <td>
                    {isPublic
                      ? <Pill tone="info">Public site</Pill>
                      : <Pill tone="mute">Workspace</Pill>}
                  </td>
                  <td>
                    {/* A prefix exists to keep the marketing site out of the
                        workspace's way on a shared origin. A host that serves the
                        PUBLIC site has no workspace on it, so the site takes the
                        root and there is nothing to choose — showing an editable
                        `/public` there would offer a setting the server ignores,
                        and put a word in the client's URLs that means nothing to
                        their customers.

                        On a workspace host it is theirs to choose, from a bounded
                        set: the server refuses anything the ERP already answers
                        (/settings, /login, every section) and /portal, which
                        invitation emails point at and which never moves. */}
                    {isPublic ? (
                      <span className="mono muted" title="This host serves the site at its root. The prefix applies to workspace hosts only.">
                        /
                      </span>
                    ) : (
                      <BaseCell
                        slug={slug}
                        host={sd.host}
                        value={sd.public_base || "/public"}
                        onSaved={onSaved}
                      />
                    )}
                  </td>
                  <td>{sd.is_primary ? <Pill tone="ok">Primary</Pill> : <span className="muted">—</span>}</td>
                  <td style={{ textAlign: "right" }}>
                    {/* The primary host is where staff sign in. Flipping it to the
                        public site would take the workspace off the only address
                        anyone has for it, so it is not offered here — and it says
                        so, because a bare dash in an actions column reads as
                        "nothing here yet" rather than "deliberately not offered". */}
                    {sd.is_primary ? (
                      <span className="muted" style={{ fontSize: 12 }}>
                        Sign-in host
                      </span>
                    ) : (
                      <span className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                        <Button
                          size="sm"
                          loading={busy === sd.host}
                          onClick={() => flip(sd.host, isPublic ? "erp" : "public")}
                        >
                          {isPublic ? "Serve workspace" : "Serve public site"}
                        </Button>
                        {canRemove && (
                          <Button size="sm" variant="danger" onClick={() => setRemoving(sd.host)}>
                            Remove
                          </Button>
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <dl className="kv" style={{ marginTop: 16 }}>
        <dt>Add a domain</dt>
        <dd className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <input
            placeholder="smartls.cm"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            style={{ width: 220 }}
            className="mono"
          />
          {/* `width: auto` like every other select on this screen. Without it the
              flex row stretches it across the whole card, next to a 220px host
              box, and the eye reads the widest control as the important one. */}
          <Select
            aria-label="What This Host Serves"
            value={surface}
            onChange={(e) => setSurface(e.target.value as "public" | "erp")}
            style={{ width: "auto" }}
          >
            <option value="public">serves the public site</option>
            <option value="erp">serves the workspace</option>
          </Select>
          <Button size="sm" onClick={add} loading={busy === "add"}>Add</Button>
        </dd>
        <dt>Site lives at</dt>
        <dd className="muted">
          The prefix saves when you press Enter or leave the box; Escape puts it
          back. A host that serves the public site uses its root, so there is
          nothing to set on that row.
        </dd>
        <dt>Still needed</dt>
        <dd className="muted">
          DNS pointing at this server, and a TLS certificate for the domain: the
          wildcard does not cover it.
        </dd>
      </dl>

      {removing && (
        <ConfirmModal
          title={`Remove ${removing}?`}
          danger
          confirmLabel="Remove Domain"
          body={
            <>
              <span className="mono">{removing}</span> stops serving this tenant at once: its
              site, portal links and anything printed with it stop working. Adding it back later
              is possible, but links sent in the meantime will have failed.
            </>
          }
          onClose={() => setRemoving(null)}
          onConfirm={() =>
            platform
              .removeDomain(slug, removing)
              .then(() => { toast(`${removing} removed`); onSaved(); })
              .catch(fail)
          }
        />
      )}
    </Card>
  );
}

function SandboxCard({ slug, t, onSaved }: { slug: string; t: TDetail; onSaved: () => void }) {
  const { toast, fail } = useToast();
  const [days, setDays] = useState(String(t.sandbox_wipe_days ?? 0));
  const [busy, setBusy] = useState(false);
  const save = () => {
    // 0 is the default and means "never" — wipes are manual. Anything above 0
    // hands a destructive job back to the cron, so it is worth typing on purpose.
    const n = parseInt(days, 10);
    if (isNaN(n) || n < 0 || n > 365) { toast("Enter 0 (never) or 1 to 365 days", "bad"); return; }
    setBusy(true);
    platform.setSandbox(slug, n)
      .then(() => { toast(n === 0 ? "Auto-wipe off: wipes are manual" : "Sandbox auto-wipe → every " + n + " days"); onSaved(); })
      .catch(fail).finally(() => setBusy(false));
  };
  const auto = Number(t.sandbox_wipe_days ?? 0) > 0;
  return (
    <Card title="Sandbox">
      <dl className="kv">
        <dt>Auto-wipe every</dt>
        <dd className="row wrap" style={{ gap: 8 }}>
          <input type="number" min={0} max={365} value={days} onChange={(e) => setDays(e.target.value)} style={{ width: 90 }} />
          <span className="muted">days, 0 for manual only</span>
          <Button size="sm" onClick={save} loading={busy}>Set</Button>
        </dd>
        <dt>Wipe mode</dt>
        <dd>{auto ? <Pill tone="warn">Automatic</Pill> : <Pill tone="mute">Manual</Pill>}</dd>
        <dt>Last wiped</dt>
        <dd>{t.last_sandbox_wipe_at ? fmtDateTime(t.last_sandbox_wipe_at as string) : <span className="muted">never recorded</span>}</dd>
        <dt>Live</dt><dd>{t.is_live ? <Pill tone="info">Yes</Pill> : <Pill tone="mute">No</Pill>}</dd>
        <dt>Created</dt><dd>{fmtDateTime(t.created_at)}</dd>
      </dl>
    </Card>
  );
}

function FeaturesCard({ slug, state }: { slug: string; state: AsyncState<FeatureRow[]> }) {
  const { toast, fail } = useToast();
  const [q, setQ] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  // The company wall has its own card above, which first says who it is about.
  const rows = useMemo(() => (state.data || []).filter((r) => r.feature_key !== "company_wall"), [state.data]);
  const shown = useMemo(() => {
    const f = q.trim().toLowerCase();
    if (!f) return rows;
    return rows.filter((r) => [r.feature_key, r.name, r.module_key].some((x) => String(x || "").toLowerCase().includes(f)));
  }, [rows, q]);

  const toggle = (r: FeatureRow) => {
    setBusyKey(r.feature_key);
    platform.setFeature(slug, r.feature_key, r.state === "on" ? "off" : "on")
      .then(() => { toast(`${r.feature_key} → ${r.state === "on" ? "off" : "on"}`); state.reload(); })
      .catch(fail).finally(() => setBusyKey(null));
  };
  const clear = (r: FeatureRow) => {
    setBusyKey(r.feature_key);
    platform.clearFeature(slug, r.feature_key)
      .then(() => { toast("Override cleared for " + r.feature_key); state.reload(); })
      .catch(fail).finally(() => setBusyKey(null));
  };

  return (
    <Card title="Features" actions={<input className="search" placeholder="Filter features…" style={{ maxWidth: 220 }} value={q} onChange={(e) => setQ(e.target.value)} />}>
      <div style={{ margin: -16 }}>
        {state.loading ? <Loading /> : (
          <div className="tbl-wrap" style={{ border: "none" }}>
            <table>
              <thead><tr><th>Feature</th><th>Module</th><th>Source</th><th>State</th><th></th></tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.feature_key}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{r.name || r.feature_key}</div>
                      <div className="mono muted">{r.feature_key}</div>
                    </td>
                    <td className="mono dim">{r.module_key || "—"}</td>
                    <td><SourcePill source={r.source} /></td>
                    <td><Pill tone={r.state === "on" ? "ok" : "mute"}>{r.state === "on" ? "On" : "Off"}</Pill></td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <Button size="sm" loading={busyKey === r.feature_key} onClick={() => toggle(r)}>
                        {r.state === "on" ? "Turn off" : "Turn on"}
                      </Button>
                      {r.source === "override" && (
                        <Button size="sm" variant="ghost" style={{ marginLeft: 6 }} onClick={() => clear(r)} title="Remove this organisation's override and go back to the plan or default">Clear</Button>
                      )}
                    </td>
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={5} className="empty">No matching features.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}

function AuditCard({ state }: { state: AsyncState<AuditRow[]> }) {
  const rows = state.data || [];
  return (
    <Card title="Recent platform activity">
      <div style={{ margin: -16 }}>
        {state.loading ? <Loading /> : rows.length === 0 ? (
          <div className="empty">No platform actions recorded for this organisation yet.</div>
        ) : (
          <div className="tbl-wrap" style={{ border: "none" }}>
            <table>
              <thead><tr><th>When</th><th>Action</th><th>Actor</th><th>Ref</th></tr></thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.audit_id}>
                    <td className="dim" style={{ whiteSpace: "nowrap" }}>{fmtDateTime(a.created_at)}</td>
                    <td>{humanizeAction(a.action)}</td>
                    <td className="dim">{a.actor_name || a.actor_email || "—"}</td>
                    <td className="mono dim">{a.entity_ref || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}
