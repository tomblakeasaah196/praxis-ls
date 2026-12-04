import { useEffect, useState } from "react";
import { fmtDateDmy, fmtDateTime } from "@/lib/format";
import { platform, type AiVendor, type GeminiModelCheck, type PostingModel } from "@/lib/api";
import { useAsync } from "@/lib/useAsync";
import { useToast } from "@/components/Toast";
import { Button, Card, ConfirmModal, Empty, Field, Loading, Pill } from "@/components/ui";
import { Callout } from "@/components/blocks";

/**
 * Deploy-wide AI vendor keys — ONE shared set every tenant's AI runtime uses.
 * Rendered as a section inside Integrations (AI is a deploy-wide integration).
 * Keys are stored encrypted and never shown after saving; each has a live test.
 *
 * This is also where the deployment chooses which chat vendor answers FIRST.
 * The API marks one row `is_chat_primary`; the runtime reads it on every call,
 * so a switch here reaches every tenant's next turn with no restart. The
 * fallback is not chosen separately — it is the default chain with the primary
 * removed, so choosing Gemini makes Claude the fallback and vice versa. Only
 * `chat_capable` vendors get the control: Groq (voice) and the embeddings
 * endpoint cannot answer a chat call and the API refuses them regardless.
 */
export function AiVendorsSection() {
  const { data, loading, error, reload } = useAsync<AiVendor[]>(() => platform.aiVendors() as Promise<AiVendor[]>);
  const rows = data || [];
  const primary = rows.find((v) => v.is_chat_primary && v.chat_capable) || null;
  // The runtime's fallback is "the default chain minus the primary". Shown so
  // the operator sees the whole chain a turn will walk, not just its head.
  // Mirrors `src/services/ai/chat-vendors.js` DEFAULT_CHAIN: Claude, then Gemini
  // (DeepSeek was retired on 3 Dec 2026).
  const head = primary ? primary.vendor : "anthropic";
  const fallbackName = ["anthropic", "gemini"].find((v) => v !== head) || "gemini";
  const fallback = rows.find((v) => v.vendor === fallbackName && v.is_active) || null;
  return (
    <section style={{ marginTop: 24 }}>
      <div style={{ marginBottom: 10 }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>AI providers</h2>
        <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
          One shared set of provider keys for the whole deployment — every tenant's AI runtime uses these. Keys are encrypted and never shown after saving.
        </div>
        {!loading && !error && rows.length > 0 && (
          <div className="row" style={{ gap: 8, marginTop: 8, fontSize: 12.5 }} data-testid="ai-chat-chain">
            <span className="dim">Chat chain:</span>
            <Pill tone="ok">{primary ? primary.display_name || primary.vendor : "Anthropic Claude (default)"}</Pill>
            <span className="muted">→</span>
            <Pill tone="mute">{fallback ? fallback.display_name || fallback.vendor : "—"}</Pill>
            <span className="muted">
              {primary ? "Chosen here; every organisation's assistant and drafting tries the primary first." : "No primary chosen yet — the code default applies."}
            </span>
          </div>
        )}
      </div>
      {loading ? <Loading /> : error ? <Empty>Couldn’t load AI providers — {error.message}</Empty> : (
        <div style={{ display: "grid", gap: 16 }}>
          {rows.map((v) => <VendorCard key={v.vendor} v={v} onSaved={reload} />)}
          {rows.length === 0 && <Empty>No AI providers configured.</Empty>}
        </div>
      )}
    </section>
  );
}

/**
 * `probe` is Claude's real-request check (src/services/ai/claude-probe.js):
 * the Praxis AI tools validated and one real question answered. Without it a
 * key that lists models read "Connected" while every question was refused.
 */
type TestResult = {
  ok: boolean;
  error?: string;
  status?: number;
  models?: number;
  stage?: string;
  probe?: { tools_checked?: number; input_tokens?: number | null; cost_usd?: number };
};

function TestButton({ vendor, onResult }: { vendor: string; onResult: (r: TestResult | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<TestResult | null>(null);
  const show = (r: TestResult | null) => {
    setRes(r);
    onResult(r);
  };
  const run = async () => {
    setBusy(true);
    show(null);
    try {
      show((await platform.testAiVendor(vendor)) as TestResult);
    } catch (e) {
      show({ ok: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="row" style={{ gap: 10 }}>
      <Button variant="ghost" size="sm" onClick={run} loading={busy}>Test</Button>
      {res && (res.ok
        ? <Pill tone="ok">Connected{typeof res.models === "number" ? ` · ${res.models} models` : ""}{res.probe ? " · Answered a real question" : ""}</Pill>
        : <Pill tone="bad">Failed{res.status ? ` · ${res.status}` : ""}</Pill>)}
    </span>
  );
}

/**
 * What the vendor did on real calls, from the runtime: the last failure in the
 * vendor's own words while it is still the latest news, else nothing. A
 * failure older than the last answer is history, so it is not shown.
 */
function LastFailure({ v }: { v: AiVendor }) {
  const f = v.last_failure;
  if (!f) return null;
  if (v.last_ok_at && new Date(v.last_ok_at).getTime() > new Date(f.at).getTime()) return null;
  return (
    <div style={{ marginTop: 12 }}>
      <Callout tone="warn">
        Last real call failed {fmtDateTime(f.at)}{f.status ? ` (${f.status})` : ""}: {f.message}
      </Callout>
    </div>
  );
}

/**
 * "Use as primary" — behind a confirmation because it changes which vendor
 * every tenant is billed to from the next turn on, and because the card's
 * Save button sits right beside it. The dialog names the outcome (which vendor
 * becomes primary, which becomes the fallback) so the operator confirms a
 * sentence, not a button.
 */
function MakePrimaryButton({ v, onDone }: { v: AiVendor; onDone: () => void }) {
  const { toast, fail } = useToast();
  const [asking, setAsking] = useState(false);
  const name = v.display_name || v.vendor;
  const ready = v.is_active && v.has_key;
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setAsking(true)}
        title={ready ? `Make ${name} the first chat provider every organisation's AI tries` : `${name} needs a saved key and Active on before it can answer first`}
      >
        Use as primary
      </Button>
      {asking && (
        <ConfirmModal
          title={`Make ${name} the primary chat provider?`}
          confirmLabel={`Make ${name} primary`}
          onClose={() => setAsking(false)}
          onConfirm={async () => {
            try {
              await platform.setAiChatPrimary(v.vendor);
              toast(`${name} is now the primary chat provider`);
              onDone();
            } catch (e) {
              fail(e);
            }
          }}
          body={
            <div style={{ display: "grid", gap: 8 }}>
              <div>
                Every tenant's assistant, drafting and copy features will try <strong>{name}</strong> first from their next
                turn. The current primary becomes the fallback. No restart is needed.
              </div>
              {!ready && (
                <div style={{ color: "var(--warn)" }}>
                  {name} has {v.has_key ? "" : "no saved key"}{!v.has_key && !v.is_active ? " and " : ""}{v.is_active ? "" : "Active off"} — until that is fixed every
                  turn will fail over to the fallback after a failed call. Save a key and switch it on first, or expect slower answers.
                </div>
              )}
              <div className="muted" style={{ fontSize: 12 }}>
                {v.vendor === "anthropic"
                  ? "Claude is priced automatically from Anthropic's price list, cache savings included, and counted against each organisation's monthly AI cap."
                  : `Spend is metered at the prices set for ${name} in each organisation's AI rates; check they are set.`}
              </div>
            </div>
          }
        />
      )}
    </>
  );
}

/**
 * Whether the configured Gemini model still exists (calls audit N3). Google
 * retires model ids; a retired one fails every Gemini request, which takes out
 * the call transcription fallback, call summaries and document vision.
 */
export function GeminiModelStatus({ refreshKey = 0 }: { refreshKey?: number }) {
  const [check, setCheck] = useState<GeminiModelCheck | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    platform.geminiModelCheck(refreshKey > 0)
      .then((c) => { if (live) { setCheck(c); setFailed(null); } })
      .catch((e: unknown) => { if (live) setFailed(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [refreshKey]);
  if (failed) return <Pill tone="warn">Model not checked · {failed.slice(0, 60)}</Pill>;
  if (!check) return <span className="muted" style={{ fontSize: 12 }}>Checking model…</span>;
  if (check.status === "ok") return <Pill tone="ok">Model {check.model} is available</Pill>;
  if (check.status === "missing") {
    return (
      <span role="alert">
        <Pill tone="bad">Model {check.model} does not exist at Google — set a current model</Pill>
      </span>
    );
  }
  if (check.status === "unusable") return <Pill tone="bad">Model {check.model} cannot generate content</Pill>;
  if (check.status === "unconfigured") return <Pill tone="warn">No Gemini key, so the model was not checked</Pill>;
  return <Pill tone="warn">Model not checked{check.http_status ? ` · ${check.http_status}` : ""}</Pill>;
}

/**
 * The model the AI-suggested dictionary posting chose for itself (meeting 6,
 * F7): the strongest generally available Gemini Pro model with Google Search
 * grounding on this key, used by that feature ONLY. Read-only — it uses the
 * Gemini credential above but not its model, and nothing here sets it.
 */
export function PostingModelStatus({ refreshKey = 0 }: { refreshKey?: number }) {
  const [m, setM] = useState<PostingModel | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    platform.dictionaryPostingModel(refreshKey > 0)
      .then((r) => { if (live) { setM(r); setFailed(null); } })
      .catch((e: unknown) => { if (live) setFailed(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [refreshKey]);
  if (failed) return <Pill tone="warn">Posting model not checked · {failed.slice(0, 60)}</Pill>;
  if (!m) return <span className="muted" style={{ fontSize: 12 }}>Choosing the posting model…</span>;
  if (m.status === "ok") return <Pill tone="ok">Dictionary posting uses {m.model} (chosen automatically)</Pill>;
  if (m.status === "fallback") {
    return <Pill tone="warn">Dictionary posting falls back to {m.model || "—"}{m.detail ? ` · ${m.detail.slice(0, 80)}` : ""}</Pill>;
  }
  return <Pill tone="warn">No Gemini key — dictionary posting uses its local suggestion</Pill>;
}

function VendorCard({ v, onSaved }: { v: AiVendor; onSaved: () => void }) {
  const { toast } = useToast();
  const [f, setF] = useState({
    current_model: v.current_model || v.default_model || "",
    endpoint_url: v.endpoint_url || "",
    api_key: "",
    is_active: v.is_active,
  });
  const [busy, setBusy] = useState(false);
  const [saves, setSaves] = useState(0);
  const [test, setTest] = useState<TestResult | null>(null);
  const set = (k: "current_model" | "endpoint_url" | "api_key") => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    try {
      // A field emptied here travels as null, which clears it (the model falls
      // back to the vendor default, the endpoint to the deploy's env config).
      // Absent means "leave it alone", so a blank sent as absent came back.
      // Only sent when the row held a value, so nothing unset is touched.
      await platform.setAiVendor(v.vendor, {
        current_model: f.current_model.trim() || (v.current_model ? null : undefined),
        endpoint_url: f.endpoint_url.trim() || (v.endpoint_url ? null : undefined),
        api_key: f.api_key || undefined,
        is_active: f.is_active,
      });
      toast(`${v.display_name || v.vendor} saved`);
      setF({ ...f, api_key: "" });
      setSaves((n) => n + 1);
      onSaved();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  };
  const title = (
    <span className="row" style={{ gap: 8 }}>
      <span>{v.display_name || v.vendor}</span>
      {v.chat_capable && v.is_chat_primary && <Pill tone="ok">Primary chat provider</Pill>}
      {v.chat_capable && !v.is_chat_primary && <Pill tone="mute">Chat fallback</Pill>}
    </span>
  );
  return (
    <Card title={title} actions={<TestButton vendor={v.vendor} onResult={setTest} />}>
      <div className="cols2">
        <Field label="Model"><input className="in" value={f.current_model} onChange={set("current_model")} placeholder="model id" /></Field>
        <Field label="Endpoint URL"><input className="in" value={f.endpoint_url} onChange={set("endpoint_url")} placeholder="https://api.provider.com/v1" /></Field>
        <Field label="API key" hint={v.has_key ? "A key is saved. Leave blank to keep it." : "No key saved yet."}>
          <input className="in" type="password" value={f.api_key} onChange={set("api_key")} placeholder="••••••••" />
        </Field>
        <Field label="Status">
          {/* Constrain the checkbox so it doesn't stretch to the input full-width rule. */}
          <label className="row" style={{ gap: 8, height: 38 }}>
            <input type="checkbox" style={{ width: 16, height: 16, flex: "0 0 auto" }} checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />
            <span>{f.is_active ? "Active" : "Inactive"}</span>
          </label>
        </Field>
      </div>
      {test && !test.ok && test.error && (
        <div style={{ marginTop: 12 }}>
          <Callout tone="bad">Test failed{test.status ? ` (${test.status})` : ""}: {test.error}</Callout>
        </div>
      )}
      <LastFailure v={v} />
      <div className="between" style={{ marginTop: 14 }}>
        <span className="row" style={{ gap: 8 }}>
          {v.has_key ? <Pill tone="ok">Key set</Pill> : <Pill tone="warn">No key</Pill>}
          {v.last_rotated_at && <span className="muted" style={{ fontSize: 12 }}>rotated {fmtDateDmy(v.last_rotated_at)}</span>}
          {v.last_ok_at && <span className="muted" style={{ fontSize: 12 }}>last answered {fmtDateTime(v.last_ok_at)}</span>}
          {v.vendor === "gemini" && <GeminiModelStatus refreshKey={saves} />}
          {v.vendor === "gemini" && <PostingModelStatus refreshKey={saves} />}
        </span>
        <span className="row" style={{ gap: 8 }}>
          {v.chat_capable && !v.is_chat_primary && <MakePrimaryButton v={v} onDone={onSaved} />}
          <Button variant="primary" onClick={save} loading={busy}>Save</Button>
        </span>
      </div>
    </Card>
  );
}
