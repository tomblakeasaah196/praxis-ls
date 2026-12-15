/**
 * Settings › Website › About: the group's story, its people and the About
 * page's photographs.
 *
 * ── WHY THE GROUP STORY IS EDITED HERE AND AN ENTITY'S IS NOT ─────────────
 *
 *   here                 the COMPANY's story: mission, vision, principles,
 *                        ESG, founding, headquarters, timeline, leaders
 *   the entity dossier   what ONE legal company does: where it operates, which
 *                        corridors, which services
 *
 * ── LEADERSHIP IS ONE TABLE WITH TWO TIERS ─────────────────────────────────
 *
 * `entity_id IS NULL` is group leadership. A company's own people are the same
 * rows with its `entity_id`, drawn by the entity network and the For Partners
 * contacts. Until D11 nothing in the product edited that tier; Company
 * Leadership below does, with the same fields.
 *
 * ── EVERY FIELD THE PAGE SHOWS (D11) ──────────────────────────────────────
 *
 * The About page draws a leader's biography, the timeline and each ESG
 * pillar's points; none had a field (WP-05). They do now. The credentials row
 * in the hero is the Proof credentials (D10), so it is not typed here.
 *
 * ── PORTRAITS ──────────────────────────────────────────────────────────────
 *
 * A portrait is a real photograph of a real person or it is nothing:
 * `AssetSlotField` does not offer `generated` for that slot, the API refuses
 * it, and 13789's constraint refuses it again at the row.
 */
import * as React from "react";
import { PageHeader } from "@/components/data-list";
import { HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AccessLink } from "@/components/ui/access-link";
import { useConfirm } from "@/components/ui/use-confirm";
import { SettingsCard, Field } from "@/components/settings/controls";
import { ErrorState } from "@/components/ui/states";
import { tr } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/site-settings-api";
import { languageName, useRequiredSiteLanguage, type SiteLang } from "@/lib/site-languages";
import { WebsiteFrame, WebsiteNav } from "./website-nav";
import { AssetSlotField } from "./website-assets";
import { AboutSectionsEditor } from "./website-about-sections";
import { PhotoSlots, altDraftsOf, saveChangedAlts, useSiteImageSlots, type AltDrafts } from "./website-images";
import { listEntities } from "@/lib/masterdata-api";
import { useCan } from "@/lib/route-access";

/** The About bands' photographs. Its hero is on the About page card. */
export const ABOUT_SLOTS = [
  "about-story",
  "about-principles",
  "about-office-1",
  "about-office-2",
  "about-office-3",
  "about-sectors",
  "about-standards",
  "about-closing",
];

/**
 * A bilingual pair, the required half first. On an English-only site the
 * French half is not drawn (it is kept as stored).
 */
function Bilingual({
  label,
  fr,
  en,
  rows = 3,
  onChange,
  readOnly,
}: {
  label: string;
  fr: string;
  en: string;
  rows?: number;
  onChange: (next: { fr: string; en: string }) => void;
  readOnly?: boolean;
}) {
  const lang = useRequiredSiteLanguage();
  const halves: SiteLang[] = lang === "fr" ? ["fr", "en"] : ["en"];
  const value = { fr, en };
  return (
    <div className={halves.length > 1 ? "grid gap-3 sm:grid-cols-2" : "grid gap-3"}>
      {halves.map((half) => (
        <Field key={half} label={halves.length > 1 ? `${label} (${languageName(half)})` : label}>
          {rows > 1 ? (
            <Textarea
              rows={rows}
              value={value[half]}
              readOnly={readOnly}
              onChange={(e) => onChange({ ...value, [half]: e.target.value })}
            />
          ) : (
            <Input value={value[half]} readOnly={readOnly} onChange={(e) => onChange({ ...value, [half]: e.target.value })} />
          )}
        </Field>
      ))}
    </div>
  );
}

const PILLARS = ["environment", "social", "governance"] as const;
const PILLAR_LABEL: Record<(typeof PILLARS)[number], string> = {
  environment: "Environment",
  social: "Social",
  governance: "Governance",
};

type Entity = { entity_id: string; legal_name: string; trading_name?: string | null };

export function WebsiteAboutPage() {
  // Every write here (the story, a leader) is `edit` on the website module
  // (site_settings.routes.js). A reader sees the page and nothing that
  // changes it.
  const can = useCan("MOD-80");
  const editable = can("edit");
  const [about, setAbout] = React.useState<api.SiteAbout | null>(null);
  const [leaders, setLeaders] = React.useState<api.Leader[] | null>(null);
  const [entities, setEntities] = React.useState<Entity[]>([]);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [confirm, confirmElement] = useConfirm();
  const photos = useSiteImageSlots();
  const [alts, setAlts] = React.useState<AltDrafts>({});

  React.useEffect(() => {
    setAlts(altDraftsOf(photos.slots));
  }, [photos.slots]);

  const load = React.useCallback(() => {
    Promise.all([api.getAbout(), api.listLeaders()])
      .then(([a, l]) => {
        setAbout(a);
        setLeaders(l);
        setLoadError(null);
      })
      .catch((e) => setLoadError(errMsg(e)));
  }, []);

  React.useEffect(load, [load]);

  // The companies an office or a team can point at. A person without Master
  // Data access sees an empty list and can still edit every other section.
  React.useEffect(() => {
    listEntities()
      .then((rows) => setEntities(Array.isArray(rows) ? rows : []))
      .catch(() => {
        /* @silent:teardown the company pickers are optional; every other section still saves. */
      });
  }, []);

  const set = <K extends keyof api.SiteAbout>(k: K, v: api.SiteAbout[K]) => {
    setSaved(false);
    setAbout((a) => (a ? { ...a, [k]: v } : a));
  };

  async function run(fn: () => Promise<unknown>) {
    // The leader fields save on blur; a reader tabbing through them must not
    // fire a write the server refuses.
    if (!editable) return;
    setBusy(true);
    setActionError(null);
    try {
      await fn();
      load();
    } catch (e) {
      setActionError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveAbout() {
    if (!about) return;
    setBusy(true);
    setActionError(null);
    try {
      await api.saveAbout(about);
      await saveChangedAlts(photos.slots, alts, ABOUT_SLOTS);
      void photos.reload();
      setSaved(true);
    } catch (e) {
      setActionError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const removeLeader = async (l: api.Leader) => {
    const ok = await confirm({
      title: tr("Remove this person from the website?"),
      body: tr("Their name, role, biography and portrait leave the About page. This cannot be undone."),
      confirmLabel: tr("Remove Person"),
      destructive: true,
    });
    if (ok) void run(() => api.deleteLeader(l.leader_id));
  };

  if (loadError) {
    return (
      <WebsiteFrame>
        <ErrorState message={loadError} action={<Button onClick={load}>{tr("Try again")}</Button>} />
      </WebsiteFrame>
    );
  }

  const group = (leaders ?? []).filter((x) => !x.entity_id);

  return (
    <WebsiteFrame>
      <div className="space-y-5">
        <PageHeader
          eyebrow={<HubCrumb area="Settings" to="/settings" />}
          title={tr("About Your Company")}
          description={tr(
            "The story on your public About page. What each legal company does is edited in its own dossier.",
          )}
        />
        <WebsiteNav />

        {actionError && (
          <Callout tone="bad" title={tr("Not saved")}>
            {actionError}
          </Callout>
        )}

        {!about ? null : (
          <>
            <SettingsCard title={tr("Positioning")}>
              <div className="space-y-4">
                <Bilingual
                  label={tr("Headline")}
                  rows={2}
                  readOnly={!editable}
                  fr={about.headline_fr ?? ""}
                  en={about.headline_en ?? ""}
                  onChange={({ fr, en }) => setAbout((a) => (a ? { ...a, headline_fr: fr, headline_en: en } : a))}
                />
                <Bilingual
                  label={tr("Summary")}
                  readOnly={!editable}
                  fr={about.summary_fr ?? ""}
                  en={about.summary_en ?? ""}
                  onChange={({ fr, en }) => setAbout((a) => (a ? { ...a, summary_fr: fr, summary_en: en } : a))}
                />
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={tr("Founded")}>
                    <Input
                      inputMode="numeric"
                      readOnly={!editable}
                      value={about.founded_year ?? ""}
                      onChange={(e) => set("founded_year", e.target.value ? Number(e.target.value) : null)}
                    />
                  </Field>
                  <Field label={tr("Headquarters")}>
                    <Input readOnly={!editable} value={about.headquarters ?? ""} onChange={(e) => set("headquarters", e.target.value)} />
                  </Field>
                </div>
                <p className="text-sm text-muted-foreground">
                  {tr("The credentials in the hero are the ones shown in Proof.")}{" "}
                  <AccessLink to="/settings/website/partners" className="text-primary-ink underline">
                    {tr("Open Proof")}
                  </AccessLink>
                </p>
              </div>
            </SettingsCard>

            <SettingsCard title={tr("How We Work")}>
              <div className="space-y-3">
                {(about.principles ?? []).map((p, i) => (
                  <div key={i} className="rounded-lg border border-[var(--border)] p-3">
                    <Bilingual
                      label={tr("Principle")}
                      rows={1}
                      readOnly={!editable}
                      fr={p.label_fr ?? ""}
                      en={p.label_en ?? ""}
                      onChange={({ fr, en }) =>
                        set("principles", about.principles.map((x, j) => (j === i ? { ...x, label_fr: fr, label_en: en } : x)))
                      }
                    />
                    <div className="mt-3">
                      <Bilingual
                        label={tr("Two Sentences")}
                        readOnly={!editable}
                        fr={p.text_fr ?? ""}
                        en={p.text_en ?? ""}
                        onChange={({ fr, en }) =>
                          set("principles", about.principles.map((x, j) => (j === i ? { ...x, text_fr: fr, text_en: en } : x)))
                        }
                      />
                    </div>
                    {editable && (
                      <div className="mt-2 flex justify-end">
                        <Button size="sm" variant="ghost" onClick={() => set("principles", about.principles.filter((_, j) => j !== i))}>
                          {tr("Remove")}
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
                {editable && (about.principles ?? []).length < 12 ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      set("principles", [...(about.principles ?? []), { label_fr: "", label_en: "", text_fr: "", text_en: "" }])
                    }
                  >
                    {tr("Add Principle")}
                  </Button>
                ) : null}
              </div>
            </SettingsCard>

            <AboutSectionsEditor
              sections={about.sections ?? {}}
              leaders={group}
              entities={entities}
              onChange={(next) => set("sections", next)}
            />

            <SettingsCard title={tr("Mission and Vision")}>
              <div className="space-y-4">
                <Bilingual
                  label={tr("Mission")}
                  readOnly={!editable}
                  fr={about.mission_fr ?? ""}
                  en={about.mission_en ?? ""}
                  onChange={({ fr, en }) => setAbout((a) => (a ? { ...a, mission_fr: fr, mission_en: en } : a))}
                />
                <Bilingual
                  label={tr("Vision")}
                  readOnly={!editable}
                  fr={about.vision_fr ?? ""}
                  en={about.vision_en ?? ""}
                  onChange={({ fr, en }) => setAbout((a) => (a ? { ...a, vision_fr: fr, vision_en: en } : a))}
                />
              </div>
            </SettingsCard>

            <TimelineCard
              items={about.timeline ?? []}
              editable={editable}
              onChange={(timeline) => set("timeline", timeline)}
            />

            <SettingsCard
              title={tr("ESG")}
              desc={tr("Three pillars, drawn on the site as an illustrated sequence rather than three columns of text.")}
            >
              <div className="space-y-4">
                {PILLARS.map((k) => (
                  <EsgPillarEditor
                    key={k}
                    label={tr(PILLAR_LABEL[k])}
                    value={about.esg?.[k] ?? {}}
                    editable={editable}
                    onChange={(next) => set("esg", { ...about.esg, [k]: next })}
                  />
                ))}
              </div>
            </SettingsCard>

            <SettingsCard title={tr("About Photographs")}>
              {photos.error ? <ErrorState message={photos.error} /> : null}
              <PhotoSlots
                keys={ABOUT_SLOTS}
                slots={photos.slots}
                drafts={alts}
                onDrafts={(next) => {
                  setSaved(false);
                  setAlts(next);
                }}
                onChanged={() => void photos.reload()}
                confirm={confirm}
              />
            </SettingsCard>

            {saved && (
              <Callout tone="ok" title={tr("Saved")}>
                {tr("Your About page picks this up on the next page load.")}
              </Callout>
            )}

            {editable && (
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={load} disabled={busy}>
                  {tr("Discard Changes")}
                </Button>
                <Button onClick={saveAbout} disabled={busy}>
                  {busy ? tr("Saving…") : tr("Save Story")}
                </Button>
              </div>
            )}
          </>
        )}

        <SettingsCard title={tr("Group Leadership")} desc={tr("The people who lead the group, on the About page.")}>
          <LeaderList
            leaders={group}
            entityId={null}
            busy={busy}
            editable={editable}
            run={run}
            onRemove={removeLeader}
            onPortrait={load}
          />
        </SettingsCard>

        <CompanyLeadership
          leaders={leaders ?? []}
          entities={entities}
          busy={busy}
          editable={editable}
          run={run}
          onRemove={removeLeader}
          onPortrait={load}
        />
      </div>
      {confirmElement}
    </WebsiteFrame>
  );
}

/** The About page's history: a year, a short label and a line or two. */
function TimelineCard({
  items,
  editable,
  onChange,
}: {
  items: api.SiteAbout["timeline"];
  editable: boolean;
  onChange: (next: api.SiteAbout["timeline"]) => void;
}) {
  const patch = (i: number, next: Partial<api.SiteAbout["timeline"][number]>) =>
    onChange(items.map((x, j) => (j === i ? { ...x, ...next } : x)));
  return (
    <SettingsCard title={tr("Timeline")}>
      <div className="space-y-3">
        {items.map((t, i) => (
          <div key={i} className="rounded-lg border border-[var(--border)] p-3">
            <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
              <Field label={tr("Year")}>
                <Input
                  inputMode="numeric"
                  maxLength={4}
                  readOnly={!editable}
                  value={t.year ? String(t.year) : ""}
                  onChange={(e) => patch(i, { year: Number(e.target.value.replace(/[^0-9]/g, "")) || 0 })}
                />
              </Field>
              <Bilingual
                label={tr("Milestone")}
                rows={1}
                readOnly={!editable}
                fr={t.label_fr ?? ""}
                en={t.label_en ?? ""}
                onChange={({ fr, en }) => patch(i, { label_fr: fr, label_en: en })}
              />
            </div>
            <div className="mt-3">
              <Bilingual
                label={tr("What Happened")}
                rows={2}
                readOnly={!editable}
                fr={t.text_fr ?? ""}
                en={t.text_en ?? ""}
                onChange={({ fr, en }) => patch(i, { text_fr: fr, text_en: en })}
              />
            </div>
            {editable && (
              <div className="mt-2 flex justify-end">
                <Button size="sm" variant="ghost" onClick={() => onChange(items.filter((_, j) => j !== i))}>
                  {tr("Remove")}
                </Button>
              </div>
            )}
          </div>
        ))}
        {editable && items.length < 40 ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              onChange([...items, { year: new Date().getFullYear(), label_fr: "", label_en: "", text_fr: "", text_en: "" }])
            }
          >
            {tr("Add Milestone")}
          </Button>
        ) : null}
      </div>
    </SettingsCard>
  );
}

/** One ESG pillar: its summary and its bullet points (at most twelve). */
function EsgPillarEditor({
  label,
  value,
  editable,
  onChange,
}: {
  label: string;
  value: api.EsgPillar;
  editable: boolean;
  onChange: (next: api.EsgPillar) => void;
}) {
  const points = value.points ?? [];
  return (
    <div className="rounded-lg border border-[var(--border)] p-4">
      <p className="mb-3 text-sm font-semibold">{label}</p>
      <Bilingual
        label={tr("Summary")}
        readOnly={!editable}
        fr={value.text_fr ?? ""}
        en={value.text_en ?? ""}
        onChange={({ fr, en }) => onChange({ ...value, text_fr: fr, text_en: en })}
      />
      <div className="mt-3 space-y-2">
        {points.map((p, i) => (
          <div key={i} className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Bilingual
                label={`${tr("Point")} ${i + 1}`}
                rows={1}
                readOnly={!editable}
                fr={p.fr ?? ""}
                en={p.en ?? ""}
                onChange={(next) => onChange({ ...value, points: points.map((x, j) => (j === i ? next : x)) })}
              />
            </div>
            {editable && (
              <Button size="sm" variant="ghost" onClick={() => onChange({ ...value, points: points.filter((_, j) => j !== i) })}>
                {tr("Remove")}
              </Button>
            )}
          </div>
        ))}
        {editable && points.length < 12 ? (
          <Button size="sm" variant="outline" onClick={() => onChange({ ...value, points: [...points, { fr: "", en: "" }] })}>
            {tr("Add Point")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

type LeaderListProps = {
  leaders: api.Leader[];
  entityId: string | null;
  busy: boolean;
  editable: boolean;
  run: (fn: () => Promise<unknown>) => Promise<void>;
  onRemove: (l: api.Leader) => void;
  onPortrait: () => void;
};

/** People, saved field by field on blur. The same form for both tiers. */
function LeaderList({ leaders, entityId, busy, editable, run, onRemove, onPortrait }: LeaderListProps) {
  const lang = useRequiredSiteLanguage();
  const bioHalves: SiteLang[] = lang === "fr" ? ["fr", "en"] : ["en"];
  return (
    <>
      {editable && (
        <div className="mb-4">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => run(() => api.createLeader({ full_name: tr("New person"), entity_id: entityId }))}
          >
            {tr("Add Person")}
          </Button>
        </div>
      )}
      {!leaders.length ? (
        <p className="text-sm text-muted-foreground">{tr("None yet.")}</p>
      ) : (
        <ul className="space-y-4">
          {leaders.map((l) => (
            <li key={l.leader_id} className="rounded-lg border border-[var(--border)] p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={tr("Name")}>
                  <Input
                    defaultValue={l.full_name}
                    readOnly={!editable}
                    onBlur={(e) =>
                      e.target.value !== l.full_name && run(() => api.updateLeader(l.leader_id, { full_name: e.target.value }))
                    }
                  />
                </Field>
                <Field label={tr("LinkedIn")}>
                  <Input
                    defaultValue={l.linkedin_url ?? ""}
                    readOnly={!editable}
                    placeholder="https://www.linkedin.com/in/…"
                    onBlur={(e) =>
                      (e.target.value || null) !== (l.linkedin_url ?? null) &&
                      run(() => api.updateLeader(l.leader_id, { linkedin_url: e.target.value || null }))
                    }
                  />
                </Field>
                {bioHalves.map((half) => (
                  <Field key={`role-${half}`} label={bioHalves.length > 1 ? `${tr("Role")} (${languageName(half)})` : tr("Role")}>
                    <Input
                      defaultValue={(half === "fr" ? l.role_fr : l.role_en) ?? ""}
                      readOnly={!editable}
                      onBlur={(e) =>
                        (e.target.value || null) !== ((half === "fr" ? l.role_fr : l.role_en) ?? null) &&
                        run(() => api.updateLeader(l.leader_id, { [`role_${half}`]: e.target.value || null }))
                      }
                    />
                  </Field>
                ))}
              </div>
              <div className={bioHalves.length > 1 ? "mt-3 grid gap-3 sm:grid-cols-2" : "mt-3 grid gap-3"}>
                {bioHalves.map((half) => (
                  <Field
                    key={`bio-${half}`}
                    label={bioHalves.length > 1 ? `${tr("Biography")} (${languageName(half)})` : tr("Biography")}
                  >
                    <Textarea
                      rows={4}
                      maxLength={4000}
                      defaultValue={(half === "fr" ? l.bio_fr : l.bio_en) ?? ""}
                      readOnly={!editable}
                      onBlur={(e) =>
                        (e.target.value || null) !== ((half === "fr" ? l.bio_fr : l.bio_en) ?? null) &&
                        run(() => api.updateLeader(l.leader_id, { [`bio_${half}`]: e.target.value || null }))
                      }
                    />
                  </Field>
                ))}
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <Field
                  label={tr("Named Contact for Partners")}
                  about={tr("Shows this person, with the email and phone beside it, on the For Partners page. Off by default.")}
                >
                  <label className="inline-flex h-9 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={Boolean(l.partner_desk)}
                      disabled={busy || !editable}
                      onChange={(e) => run(() => api.updateLeader(l.leader_id, { partner_desk: e.target.checked }))}
                    />
                    {tr("Show on For Partners")}
                  </label>
                </Field>
                <Field label={tr("Email")}>
                  <Input
                    type="email"
                    defaultValue={l.email ?? ""}
                    readOnly={!editable}
                    onBlur={(e) =>
                      (e.target.value || null) !== (l.email ?? null) &&
                      run(() => api.updateLeader(l.leader_id, { email: e.target.value || null }))
                    }
                  />
                </Field>
                <Field label={tr("Phone")}>
                  <Input
                    type="tel"
                    defaultValue={l.phone ?? ""}
                    readOnly={!editable}
                    onBlur={(e) =>
                      (e.target.value || null) !== (l.phone ?? null) &&
                      run(() => api.updateLeader(l.leader_id, { phone: e.target.value || null }))
                    }
                  />
                </Field>
              </div>
              <div className="mt-3">
                <AssetSlotField
                  slot="leader-portrait"
                  ownerId={l.leader_id}
                  currentId={l.photo_vault_id ?? null}
                  disabled={busy}
                  onChange={onPortrait}
                />
              </div>
              {editable && (
                <div className="mt-3 flex justify-end">
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => onRemove(l)}>
                    {tr("Remove")}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** A company's own team: shown in the entity network and as the For
 *  Partners contacts. One company at a time. */
function CompanyLeadership(props: Omit<LeaderListProps, "leaders" | "entityId"> & { leaders: api.Leader[]; entities: Entity[] }) {
  const { entities, leaders } = props;
  const [entityId, setEntityId] = React.useState<string>("");
  React.useEffect(() => {
    if (!entityId && entities[0]) setEntityId(entities[0].entity_id);
  }, [entities, entityId]);
  if (!entities.length) return null;
  return (
    <SettingsCard title={tr("Company Leadership")} desc={tr("Each company's own people, shown with that company on the site.")}>
      <div className="mb-4 max-w-md">
        <Field label={tr("Company")}>
          <select
            className="h-9 w-full rounded-md border border-input bg-card px-2 text-sm"
            value={entityId}
            onChange={(e) => setEntityId(e.target.value)}
          >
            {entities.map((e) => (
              <option key={e.entity_id} value={e.entity_id}>
                {e.trading_name || e.legal_name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {entityId ? (
        <LeaderList {...props} entityId={entityId} leaders={leaders.filter((l) => l.entity_id === entityId)} />
      ) : null}
    </SettingsCard>
  );
}
