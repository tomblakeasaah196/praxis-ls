import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import { Info, Inbox } from "lucide-react";
import { titleCase } from "@/lib/format";

/* Button ------------------------------------------------------------------ */
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "ghost" | "danger" | "default";
  size?: "sm" | "md";
  loading?: boolean;
};
export function Button({ variant = "default", size = "md", loading, children, className = "", disabled, type = "button", ...rest }: BtnProps) {
  const cls = ["btn", variant !== "default" ? variant : "", size === "sm" ? "sm" : "", className].filter(Boolean).join(" ");
  return (
    <button type={type} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <span className="spin" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

/* Info hint: the ⓘ ---------------------------------------------------------
 *
 * Supporting text does not get printed on the page (CLAUDE.md, fifth rule). It
 * sits behind this button. It is a SIBLING of what it explains, never a child:
 * inside a label or heading its name would join that element's accessible name.
 */
export function InfoHint({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <span className="info-hint" ref={box}>
      <button type="button" aria-label={`About ${label}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <Info size={16} strokeWidth={1.7} aria-hidden="true" />
      </button>
      {open && (
        <span className="info-pop" id={id} role="note">
          {children}
        </span>
      )}
    </span>
  );
}

/* Field --------------------------------------------------------------------
 *
 * The hint is behind the ⓘ, and hidden is not deleted: the text stays in a
 * visually hidden node and the CONTROL points at it with aria-describedby.
 */
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const only = Children.count(children) === 1 && isValidElement(children) ? (children as ReactElement<Record<string, unknown>>) : null;
  const control = only
    ? cloneElement(only, {
        id: (only.props.id as string | undefined) ?? id,
        "aria-describedby": [only.props["aria-describedby"], hintId].filter(Boolean).join(" ") || undefined,
      })
    : children;
  return (
    <div>
      <div className="field-label">
        <label className="f" htmlFor={only ? ((only.props.id as string | undefined) ?? id) : undefined}>
          {label}
        </label>
        {hint && <InfoHint label={label}>{hint}</InfoHint>}
      </div>
      {control}
      {hint && (
        <span id={hintId} className="sr-only">
          {hint}
        </span>
      )}
    </div>
  );
}

/* Pills ------------------------------------------------------------------- */
export type Tone = "ok" | "warn" | "bad" | "info" | "mute" | "accent";
export function Pill({ tone = "mute", children, dot }: { tone?: Tone; children: ReactNode; dot?: boolean }) {
  return (
    <span className={"pill " + tone}>
      {dot && <span className="dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

/**
 * An organisation's one-word state. The registry keeps two facts, `status`
 * (provisioned, suspended, archived) and `is_live` (switched out of Test), and
 * printing both read "LIVE Live" on a provisioned organisation that was live,
 * and "LIVE" on one that was not. One word, in this order: Suspended and
 * Archived win, then Setting Up, then Live or In Test.
 */
export type OrgState = "suspended" | "archived" | "setting-up" | "live" | "in-test";
export const ORG_STATE: Record<OrgState, { label: string; tone: Tone }> = {
  suspended: { label: "Suspended", tone: "bad" },
  archived: { label: "Archived", tone: "mute" },
  "setting-up": { label: "Setting Up", tone: "warn" },
  live: { label: "Live", tone: "ok" },
  "in-test": { label: "In Test", tone: "info" },
};
export function orgState(status?: string | null, isLive?: boolean | null): OrgState {
  const s = String(status || "").toUpperCase();
  if (s === "SUSPENDED") return "suspended";
  if (s === "ARCHIVED") return "archived";
  if (s !== "LIVE") return "setting-up";
  return isLive ? "live" : "in-test";
}

export function StatusPill({ status, isLive }: { status?: string | null; isLive?: boolean | null }) {
  const st = ORG_STATE[orgState(status, isLive)];
  return (
    <Pill tone={st.tone} dot>
      {st.label}
    </Pill>
  );
}

export function SourcePill({ source }: { source: string }) {
  const map: Record<string, Tone> = { override: "info", plan: "ok", default: "mute" };
  return <Pill tone={map[source] || "mute"}>{titleCase(source)}</Pill>;
}

/* Card -------------------------------------------------------------------- */
export function Card({
  title,
  about,
  actions,
  children,
  className = "",
  style,
  flush,
}: {
  title?: ReactNode;
  /** Supporting text for the card, behind an ⓘ next to its title. */
  about?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** The body has no padding: a table or a list that runs edge to edge. */
  flush?: boolean;
}) {
  return (
    <section className={"card " + className} style={style}>
      {(title || actions) && (
        <div className="hd">
          <div className="row" style={{ gap: 2 }}>
            <h3>{title}</h3>
            {about && <InfoHint label={typeof title === "string" ? title : "This Section"}>{about}</InfoHint>}
          </div>
          {actions}
        </div>
      )}
      <div className={"bd" + (flush ? " flush" : "")}>{children}</div>
    </section>
  );
}

/* Page header --------------------------------------------------------------
 *
 * The page's one h1, in Newsreader. `desc` is supporting text, so it sits behind
 * the ⓘ beside the title rather than under it. `sub` is a short line that IS
 * the information (a build number, a count), and stays visible.
 */
export function PageHeader({ title, desc, sub, actions }: { title: string; desc?: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="pagehd">
      <div style={{ minWidth: 0 }}>
        <div className="title">
          <h1>{title}</h1>
          {desc && <InfoHint label={title}>{desc}</InfoHint>}
        </div>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

/* Loading / empty --------------------------------------------------------- */
export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div className="center-load" role="status">
      <span className="spin" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
export function Empty({ children, title, action }: { children?: ReactNode; title?: string; action?: ReactNode }) {
  return (
    <div className="card">
      <div className="empty-state">
        <span className="glyph">
          <Inbox size={22} strokeWidth={1.6} aria-hidden="true" />
        </span>
        {title && <b>{title}</b>}
        {children && <span>{children}</span>}
        {action}
      </div>
    </div>
  );
}

/* Modal ------------------------------------------------------------------- */
export function Modal({ title, children, footer, onClose, maxWidth }: { title: ReactNode; children: ReactNode; footer?: ReactNode; onClose: () => void; maxWidth?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Callers pass a new onClose on every render. Held in a ref so the effect below runs once, when
  // the window opens: depending on it re-focused the first field on every keystroke.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const first = box.current?.querySelector<HTMLElement>("input, select, textarea, button:not([disabled])");
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
      if (e.key !== "Tab" || !box.current) return;
      const f = Array.from(box.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex='-1'])"));
      if (!f.length) return;
      const [a, z] = [f[0], f[f.length - 1]];
      if (e.shiftKey && document.activeElement === a) {
        e.preventDefault();
        z.focus();
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault();
        a.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal card" style={maxWidth ? { maxWidth } : undefined} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={box}>
        <div className="hd">
          <h3 id={titleId}>{title}</h3>
        </div>
        <div className="bd">{children}</div>
        {footer && <div className="ft">{footer}</div>}
      </div>
    </div>
  );
}

/* Confirm dialog ---------------------------------------------------------- */
export function ConfirmModal({ title, body, confirmLabel = "Confirm", danger, onConfirm, onClose }: {
  title: string; body: ReactNode; confirmLabel?: string; danger?: boolean;
  onConfirm: () => Promise<unknown> | void; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={danger ? "danger" : "primary"} onClick={go} loading={busy}>{confirmLabel}</Button>
        </>
      }
    >
      <div className="dim" style={{ fontSize: 14 }}>{body}</div>
    </Modal>
  );
}
