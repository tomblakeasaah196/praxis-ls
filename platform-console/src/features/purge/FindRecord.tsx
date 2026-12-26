/**
 * New Purge, step one: the organisation, the kind of record (in groups, as the
 * app sorts its own work), and the search. A record is added to the request; a
 * person is chosen alone.
 */
import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { platform } from "@/lib/api";
import { useAsync } from "@/lib/useAsync";
import { fmtDateDmy } from "@/lib/format";
import type { TenantListRow } from "@/lib/types";
import { isParty, purge, statusLabel, TYPE_GROUPS, TYPE_LABEL, type PurgeType, type SearchHit } from "@/lib/purge";
import { Button, Card, Field, Pill } from "@/components/ui";
import { Select } from "@/components/ui/select";
import { EmptyState, Segmented } from "@/components/blocks";
import { DateField } from "@/components/DateField";
import { useToast } from "@/components/Toast";

export type Hit = SearchHit & { title?: string | null; party?: string | null; file_ref?: string | null; created_at?: string | null; kind?: string | null };

/** The line under a hit: each word once, and never the number again. */
const detail = (h: Hit, person: boolean) =>
  [person ? h.label : h.title, h.party, h.file_ref, h.kind].filter((x, i, all) => x && x !== h.number && all.indexOf(x) === i).join(" · ");

const placeholder = (type: PurgeType) =>
  type === "person" ? "Name, email or staff number" : isParty(type) ? "Name, reference or email" : "Number, name or operation file";

export function FindRecord({
  slug,
  onSlug,
  type,
  onType,
  isChosen,
  onChoose,
}: {
  slug: string;
  onSlug: (slug: string) => void;
  type: PurgeType;
  onType: (type: PurgeType) => void;
  /** Already in the request, or the person being looked at. */
  isChosen: (h: Hit) => boolean;
  onChoose: (h: Hit) => void;
}) {
  const { fail } = useToast();
  const tenants = useAsync<TenantListRow[]>(() => platform.tenants() as Promise<TenantListRow[]>, []);
  const [text, setText] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const person = type === "person";
  const group = TYPE_GROUPS.find((g) => g.types.includes(type))!;
  const live = (tenants.data || []).filter((t) => String(t.status).toUpperCase() === "LIVE");

  useEffect(() => setHits(null), [slug, type]);

  async function find() {
    if (!slug) return;
    setSearching(true);
    try {
      setHits((await purge.search(slug, type, text.trim(), person ? undefined : from || undefined, person ? undefined : to || undefined)) as Hit[]);
    } catch (e) {
      fail(e);
    } finally {
      setSearching(false);
    }
  }

  return (
    <Card title="Find It">
      <div className="stack" style={{ gap: 14 }}>
        <div className="form-grid">
          <Field label="Organisation">
            <Select value={slug} onChange={(e) => onSlug(e.target.value)} disabled={tenants.loading}>
              <option value="">Choose an organisation</option>
              {live.map((t) => <option key={t.slug} value={t.slug}>{t.display_name}</option>)}
            </Select>
          </Field>
          <Field label="Record Group">
            <Select value={group.key} onChange={(e) => onType(TYPE_GROUPS.find((g) => g.key === e.target.value)!.types[0])}>
              {TYPE_GROUPS.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
            </Select>
          </Field>
        </div>
        <Segmented label="Record Type" value={type} onChange={onType} options={group.types.map((t) => [t, TYPE_LABEL[t]] as const)} />
        <form
          className="row"
          style={{ gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}
          onSubmit={(e) => {
            e.preventDefault();
            void find();
          }}
        >
          <div style={{ flex: "1 1 260px" }}>
            <Field label="Search">
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder(type)} />
            </Field>
          </div>
          {!person && (
            <>
              <div>
                <Field label="From"><DateField value={from} onChange={setFrom} /></Field>
              </div>
              <div>
                <Field label="To"><DateField value={to} onChange={setTo} /></Field>
              </div>
            </>
          )}
          <Button type="submit" variant="primary" loading={searching} disabled={!slug}>Search</Button>
        </form>
        {hits && (hits.length === 0 ? (
          <EmptyState icon={Search} title="Nothing found" />
        ) : (
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>{TYPE_LABEL[type]}</th><th>Detail</th><th>Status</th><th>Created</th><th></th></tr></thead>
              <tbody>
                {hits.map((h) => {
                  const chosen = isChosen(h);
                  return (
                    <tr key={h.id} aria-selected={chosen}>
                      <td className="mono">{person ? h.number || h.staff_no || "No email" : h.number || h.label || h.id.slice(0, 8)}</td>
                      <td>{detail(h, person)}</td>
                      <td>
                        {h.status && <Pill tone="mute">{statusLabel(h.status)}</Pill>}
                        {person && h.has_login === false && <> <Pill tone="info">No Sign-In</Pill></>}
                        {h.also_supplier && <> <Pill tone="info">Also a Supplier</Pill></>}
                        {h.also_client && <> <Pill tone="info">Also a Client</Pill></>}
                      </td>
                      <td className="dim">{fmtDateDmy(h.created_at || h.date || null)}</td>
                      <td style={{ textAlign: "right" }}>
                        <Button size="sm" variant={chosen ? "primary" : "default"} onClick={() => onChoose(h)} aria-pressed={chosen}>
                          {person ? (chosen ? "Chosen" : "Choose") : chosen ? "Added" : "Add"}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </Card>
  );
}
