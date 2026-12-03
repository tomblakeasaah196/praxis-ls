import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { isMainUnreachable, platform, saveSession } from "@/lib/api";
import { renewPass, storedPass, watchAvailable } from "@/lib/watch-api";
import { Button, Field } from "@/components/ui";
import { Callout } from "@/components/blocks";
import { useToast } from "@/components/Toast";
import logo from "@/assets/praxis-ls-logo.webp";

export function Login() {
  const nav = useNavigate();
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [down, setDown] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setDown(false);
    try {
      const data = await platform.login(email.trim(), password);
      saveSession(data.access_token, data.refresh_token ?? null, data.user);
      // The pass for the ops server's watch screens, for a later outage.
      void renewPass(true);
      toast("Welcome, " + (data.user.full_name || data.user.email));
      nav("/overview");
    } catch (e2) {
      setDown(isMainUnreachable(e2));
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
            {err && (
              <Callout
                tone="bad"
                action={down && watchAvailable() && storedPass() ? <Link to="/ops/server">Open Ops Server</Link> : undefined}
              >
                {err}
              </Callout>
            )}
            <Button variant="primary" type="submit" loading={busy} style={{ width: "100%", minHeight: 44 }}>
              Sign In
            </Button>
          </form>
          <p className="muted" style={{ fontSize: 13, marginTop: 28 }}>
            You see each organisation&rsquo;s set-up and health, never its business records.
          </p>
        </div>
      </div>
    </div>
  );
}
