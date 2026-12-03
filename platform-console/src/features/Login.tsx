import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { platform, saveSession, session, setBase } from "@/lib/api";
import { Button, Field } from "@/components/ui";
import { Callout } from "@/components/blocks";
import { useToast } from "@/components/Toast";
import logo from "@/assets/praxis-ls-logo.webp";

export function Login() {
  const nav = useNavigate();
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [base, setBaseVal] = useState(session.base);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const clean = base.trim().replace(/\/$/, "");
    setBase(clean);
    try {
      const data = await platform.login(email.trim(), password);
      saveSession(clean, data.access_token, data.refresh_token ?? null, data.user);
      toast("Welcome, " + (data.user.full_name || data.user.email));
      nav("/overview");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <div className="login-side">
        <img src={logo} alt="Praxis LS" width={170} height={40} />
        <p className="line">Every organisation on Praxis LS, run from one place.</p>
        <p className="foot">Engineered by JBS Praxis</p>
      </div>
      <div className="login-main">
        <div className="login-card">
          <img className="mobile-logo" src={logo} alt="Praxis LS" width={153} height={36} />
          <h1>Sign In</h1>
          <p className="muted" style={{ marginBottom: 28 }}>Praxis LS Admin</p>
          <form className="stack" onSubmit={submit}>
            <Field label="Email">
              <input type="email" autoComplete="username" placeholder="you@praxisls.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            <Field label="Password">
              <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
            {err && <Callout tone="bad">{err}</Callout>}
            <Button variant="primary" type="submit" loading={busy} style={{ width: "100%", minHeight: 44 }}>
              Sign In
            </Button>
            <details style={{ fontSize: 13 }}>
              <summary className="muted" style={{ cursor: "pointer", minHeight: 32 }}>API Endpoint</summary>
              <input style={{ marginTop: 8 }} aria-label="API endpoint" value={base} onChange={(e) => setBaseVal(e.target.value)} />
            </details>
          </form>
          <p className="muted" style={{ fontSize: 13, marginTop: 28 }}>
            You see each organisation&rsquo;s set-up and health, never its business records.
          </p>
        </div>
      </div>
    </div>
  );
}
