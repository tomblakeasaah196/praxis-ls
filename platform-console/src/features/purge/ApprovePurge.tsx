/**
 * The CEO's answer to a purge request (PRG-04), opened from the emailed link.
 * No console account: the link is the credential, valid 72 hours and once.
 * The CEO reads what would happen, signs with their name, and approves or
 * declines. Approving deletes nothing by itself: a Praxis admin still runs it
 * with their password and an emailed code.
 */
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import logo from "@/assets/praxis-ls-logo.webp";
import { fmtDateTime } from "@/lib/format";
import { failMessage } from "@/lib/fail-message";
import { approval, type ApprovalView } from "@/lib/purge";
import { Button, Field, Loading } from "@/components/ui";
import { Callout, KeyValue } from "@/components/blocks";

export function ApprovePurge() {
  const { token = "" } = useParams();
  const [view, setView] = useState<ApprovalView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [declining, setDeclining] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<"approved" | "declined" | null>(null);

  useEffect(() => {
    approval
      .view(token)
      .then((v) => {
        setView(v);
        if (v.ceo_name) setName(v.ceo_name);
      })
      .catch((e) => setErr(failMessage(e)));
  }, [token]);

  async function answer(decision: "approve" | "decline") {
    setBusy(true);
    setErr(null);
    try {
      const out = await approval.decide(token, {
        decision,
        name: name.trim(),
        ...(decision === "decline" && note.trim() ? { note: note.trim() } : {}),
      });
      setDone(out.status === "approved" ? "approved" : "declined");
    } catch (e) {
      setErr(failMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const person = view?.kind === "person";

  return (
    <div style={{ maxWidth: 680, margin: "40px auto", padding: "0 16px" }}>
      <img
        src={logo}
        alt="Praxis LS"
        width={153}
        height={36}
        style={{ marginBottom: 24 }}
      />
      {!view && !err && <Loading label="Opening the request" />}
      {!view && err && <Callout tone="bad">{err}</Callout>}
      {view && (
        <div className="card">
          <div className="hd">
            <h1 style={{ fontSize: 24, margin: 0 }}>
              {person
                ? `Remove ${view.record.replace(/^Person /, "")}?`
                : `Delete ${view.record} for good?`}
            </h1>
          </div>
          <div className="bd stack" style={{ gap: 16 }}>
            <KeyValue
              items={[
                ["Organisation", view.organisation || ""],
                [
                  "Reference",
                  <span className="mono" key="r">
                    {view.ref}
                  </span>,
                ],
                [
                  "Asked By",
                  `${view.asked_by}, Praxis LS, ${fmtDateTime(view.asked_at)}`,
                ],
                ["Reason", view.reason],
                ["Link Valid Until", fmtDateTime(view.expires_at)],
              ]}
            />
            {person ? (
              <div>
                <b>What Would Happen</b>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {view.categories
                    .filter((c) => c.count)
                    .map((c) => (
                      <li key={c.label}>
                        {c.label} ({c.count}): {c.outcome}
                      </li>
                    ))}
                  <li>
                    Their sign-in is closed, their access to every mailbox ends,
                    and their employee record is marked Terminated.
                  </li>
                  <li>Their name stays on everything they already did.</li>
                </ul>
              </div>
            ) : (
              <div>
                <b>What Would Be Deleted</b>
                <p className="dim" style={{ margin: "4px 0" }}>
                  {view.summary}
                </p>
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {(view.items || []).map((line, i) => (
                    <li key={`item-${i}`}>{line}</li>
                  ))}
                  {view.documents.map((d, i) => (
                    <li key={i}>
                      {d.what}
                      {d.number ? ` ${d.number}` : ""}
                      {d.status
                        ? ` (${d.status.toLowerCase().replace(/_/g, " ")})`
                        : ""}
                    </li>
                  ))}
                  {view.journal_entries > 0 && (
                    <li>
                      {view.journal_entries} journal{" "}
                      {view.journal_entries === 1 ? "entry" : "entries"} posted
                      by these documents
                    </li>
                  )}
                </ul>
                {view.mail && (
                  <>
                    <b style={{ display: "block", marginTop: 12 }}>Emails</b>
                    <p style={{ margin: "4px 0 0" }}>{view.mail.sentence}</p>
                  </>
                )}
                {view.numbers.length > 0 && (
                  <>
                    <b style={{ display: "block", marginTop: 12 }}>Numbers</b>
                    <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                      {view.numbers.map((n) => (
                        <li key={n.number}>
                          {n.number}:{" "}
                          {n.outcome === "freed"
                            ? "becomes free and is reused by the next document"
                            : "stays unused; the gap is recorded"}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
            {view.warnings.length > 0 && (
              <Callout tone="warn">
                <b>Already sent, received or signed</b>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {view.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </Callout>
            )}

            {(view.counted || []).length > 0 && (
              <Callout tone="warn">
                <b>Already counted in an approved check</b>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {(view.counted || []).map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </Callout>
            )}

            {(view.notes || []).length > 0 && (
              <Callout>
                <b>Good to know</b>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {(view.notes || []).map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </Callout>
            )}

            {done ? (
              <Callout tone={done === "approved" ? "ok" : "info"}>
                {done === "approved"
                  ? "Approved. Praxis LS will run it and email you a receipt of what was done."
                  : "Declined. Nothing will be deleted, and Praxis LS has been told."}
              </Callout>
            ) : view.status !== "awaiting_ceo" ? (
              <Callout tone="info">
                {view.status === "expired"
                  ? "This link has expired. Ask Praxis LS to send a new one."
                  : "This request was already answered."}
              </Callout>
            ) : (
              <div className="stack" style={{ gap: 12 }}>
                <Field
                  label="Your Full Name"
                  hint="Typing your name signs your answer. It is kept with the time and your network address."
                >
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    autoComplete="name"
                  />
                </Field>
                {declining && (
                  <Field label="Why Not (Optional)">
                    <textarea
                      rows={2}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      maxLength={2000}
                    />
                  </Field>
                )}
                {err && <Callout tone="bad">{err}</Callout>}
                <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
                  {declining ? (
                    <>
                      <Button
                        variant="primary"
                        onClick={() => answer("decline")}
                        loading={busy}
                        disabled={name.trim().length < 2}
                      >
                        Decline
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => setDeclining(false)}
                        disabled={busy}
                      >
                        Back
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        variant="danger"
                        onClick={() => answer("approve")}
                        loading={busy}
                        disabled={name.trim().length < 2}
                      >
                        {person
                          ? "Approve the Removal"
                          : "Approve the Deletion"}
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => setDeclining(true)}
                        disabled={busy}
                      >
                        Decline
                      </Button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
