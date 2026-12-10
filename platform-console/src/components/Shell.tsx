/**
 * The console's frame, drawn twice on purpose (owner, 3 Dec 2026: "Desktop
 * full and mobile full"). Neither is the other one squeezed or stretched.
 *
 *   Desktop (900px and wider): a white sidebar with the Praxis LS logo and the
 *   areas, a top bar with where you are and the bell, the area's tabs, and the
 *   page, which alone scrolls.
 *
 *   Phone (under 900px): an app header (the mark, the area, the bell, you), the
 *   area's tabs as a sideways strip, the page, and a bottom bar of five places
 *   within thumb reach, with More opening a sheet for everything else.
 *
 * Both read the one map in nav.ts.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { BellRing, ChevronRight, Download, KeyRound, LogOut, Menu, RefreshCw, UserRound } from "lucide-react";
import { clearSession } from "@/lib/api";
import { openMyProfile, subtitleFor, useMe } from "@/lib/profile";
import { PersonAvatar, ProfileEditorHost } from "@/components/Profile";
import { useToast } from "@/components/Toast";
import { NotificationBell } from "@/components/NotificationBell";
import { Modal } from "@/components/ui";
import { AlertsSwitch } from "@/components/AlertsSwitch";
import { accountPage, canOpenPath, locate, pageMatches, visibleAreas, type NavArea } from "@/components/nav";
import { usePwa } from "@/lib/pwa";
import { useMainReachable } from "@/lib/reachability";
import { renewPass, watchAvailable } from "@/lib/watch-api";
import { Callout } from "@/components/blocks";
import logo from "@/assets/praxis-ls-logo.webp";
import mark from "@/assets/praxis-ls-mark.webp";

const PHONE = "(max-width: 899.98px)";

export function useIsPhone() {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE);
    const on = () => setPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return phone;
}

export function Shell({ children }: { children: ReactNode }) {
  const phone = useIsPhone();
  const { pathname } = useLocation();
  const areas = visibleAreas();
  const here = locate(areas, pathname);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [pathname]);

  // Keep this device's pass for the ops server's watch screens fresh while the
  // main server can issue one (lib/watch-api.ts renews at most once a day).
  useEffect(() => {
    void renewPass();
  }, []);

  const reachable = useMainReachable();
  const offerOpsServer = watchAvailable() && canOpenPath("/ops/server");
  // These three say it themselves and show the second server's view instead.
  const explainsItself = pathname === "/ops" || pathname === "/ops/backups" || pathname === "/ops/server";

  const page = (
    <div className="page-scroll" ref={scroller}>
      <main className="main" id="main">
        {!reachable && !explainsItself && (
          <div style={{ marginBottom: 16 }} role="status">
            <Callout tone="bad" action={offerOpsServer ? <Link to="/ops/server">Open Ops Server</Link> : undefined}>
              The main server is not answering, so this screen cannot load.
            </Callout>
          </div>
        )}
        {children}
      </main>
    </div>
  );

  return (
    <div className="app">
      {phone ? <PhoneFrame areas={areas} here={here} pathname={pathname} page={page} /> : <DesktopFrame areas={areas} here={here} page={page} pathname={pathname} />}
      <UpdateNotice />
      <ProfileEditorHost />
    </div>
  );
}

type Here = ReturnType<typeof locate>;

/* ── Desktop ──────────────────────────────────────────────────────────────── */

function DesktopFrame({ areas, here, page, pathname }: { areas: NavArea[]; here: Here; page: ReactNode; pathname: string }) {
  const singles = areas.filter((a) => a.pages.length === 1 && a.key !== "platform" && a.key !== "access");
  const groups = areas.filter((a) => !singles.includes(a));
  const { canInstall, install } = usePwa();
  return (
    <>
      <aside className="rail" aria-label="Console">
        <Link to="/overview" className="brand" aria-label="Praxis LS Admin, Home">
          <img src={logo} alt="Praxis LS" width={128} height={30} />
          <span className="env">Admin</span>
        </Link>
        <nav aria-label="Main">
          {singles.map((a) => (
            <NavItem key={a.key} to={a.pages[0].to} label={a.pages[0].label} icon={a.pages[0].icon} active={pageMatches(a.pages[0], pathname)} />
          ))}
          {groups.map((a) => (
            <div className="group" key={a.key} role="group" aria-labelledby={`grp-${a.key}`}>
              <div className="group-name" id={`grp-${a.key}`}>
                {a.label}
              </div>
              {a.pages.map((p) => (
                <NavItem key={p.to} to={p.to} label={p.label} icon={p.icon} active={pageMatches(p, pathname)} />
              ))}
            </div>
          ))}
        </nav>
        <div className="me">
          <AccountMenu />
          <div className="made">
            Engineered by <b>JBS Praxis</b>
          </div>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="crumb">
            {here.area && here.page && here.area.label !== here.page.label ? (
              <>
                <span>{here.area.label}</span>
                <ChevronRight size={16} aria-hidden="true" />
                {here.leaf ? <Link to={here.page.to}>{here.page.label}</Link> : <b>{here.page.label}</b>}
                {here.leaf && (
                  <>
                    <ChevronRight size={16} aria-hidden="true" />
                    <b>{here.leaf}</b>
                  </>
                )}
              </>
            ) : (
              <b>{here.page?.label ?? accountPage(pathname)?.label ?? "Praxis LS Admin"}</b>
            )}
          </div>
          <div className="tools">
            {canInstall && (
              <button type="button" className="btn sm" onClick={() => void install()}>
                <Download size={16} aria-hidden="true" />
                Install App
              </button>
            )}
            <NotificationBell />
          </div>
        </header>
        {here.area && here.area.pages.length > 1 && (
          <nav className="areatabs" aria-label={here.area.label}>
            <AreaTabs area={here.area} pathname={pathname} />
          </nav>
        )}
        {page}
      </div>
    </>
  );
}

function NavItem({ to, label, icon: Icon, active }: { to: string; label: string; icon: NavArea["icon"]; active: boolean }) {
  return (
    // className as a FUNCTION: a string lets NavLink add its own "active" by
    // prefix, so Status (/ops) lit up on every /ops/* page beside the real one.
    <NavLink to={to} className={() => "navitem" + (active ? " active" : "")} aria-current={active ? "page" : undefined}>
      <Icon size={19} strokeWidth={1.6} aria-hidden="true" />
      {label}
    </NavLink>
  );
}

function AreaTabs({ area, pathname }: { area: NavArea; pathname: string }) {
  return (
    <div className="tabs-strip">
      {area.pages.map((p) => {
        const on = pageMatches(p, pathname);
        return (
          <Link key={p.to} to={p.to} className={on ? "on" : undefined} aria-current={on ? "page" : undefined}>
            {p.label}
          </Link>
        );
      })}
    </div>
  );
}

/** You, and what you can do about you: alerts on this device, sign out. */
function AccountMenu() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const u = useMe();
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div className="menu-anchor" ref={box} style={{ display: "block" }}>
      <button type="button" className="me-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <PersonAvatar user={u} />
        <span className="who">
          <b>{u?.full_name || u?.email || "Signed In"}</b>
          <span>{subtitleFor(u)}</span>
        </span>
      </button>
      {open && (
        <div className="menu up" style={{ width: 300 }}>
          <AccountBody onDone={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

function AccountBody({ onDone }: { onDone: () => void }) {
  const nav = useNavigate();
  const { toast } = useToast();
  const u = useMe();
  const signOut = () => {
    onDone();
    clearSession();
    toast("Signed out");
    nav("/login");
  };
  return (
    <>
      <div style={{ padding: "10px 12px 6px" }}>
        <div style={{ fontWeight: 600 }}>{u?.full_name || "Signed In"}</div>
        <div className="muted" style={{ fontSize: 13, overflowWrap: "anywhere" }}>
          {u?.email}
        </div>
      </div>
      {/* The menu closes first: the window lives at the frame (ProfileEditorHost),
          so it outlives the menu it was opened from. */}
      <button
        type="button"
        disabled={!u}
        onClick={() => {
          onDone();
          openMyProfile();
        }}
      >
        <UserRound size={17} strokeWidth={1.7} aria-hidden="true" />
        Edit Profile
      </button>
      <button
        type="button"
        onClick={() => {
          onDone();
          nav("/my-security");
        }}
      >
        <KeyRound size={17} strokeWidth={1.7} aria-hidden="true" />
        My Security
      </button>
      <hr />
      <AlertsSwitch />
      <hr />
      <button type="button" onClick={signOut}>
        <LogOut size={17} strokeWidth={1.7} aria-hidden="true" />
        Sign Out
      </button>
    </>
  );
}


/* ── Phone ────────────────────────────────────────────────────────────────── */

function PhoneFrame({ areas, here, pathname, page }: { areas: NavArea[]; here: Here; pathname: string; page: ReactNode }) {
  const [more, setMore] = useState(false);
  const [me, setMe] = useState(false);
  const u = useMe();
  const bottom = areas.filter((a) => a.bottom).slice(0, 4);
  const rest = areas.filter((a) => !bottom.includes(a));
  const inMore = !!here.area && rest.includes(here.area);

  useEffect(() => {
    setMore(false);
    setMe(false);
  }, [pathname]);

  return (
    <>
      <header className="phone phone-head">
        <div className="bar">
          <Link to="/overview" aria-label="Praxis LS Admin, Home" style={{ display: "flex", alignItems: "center", minHeight: 44 }}>
            <img src={mark} alt="" width={28} height={34} />
            <span className="name">{here.area?.label ?? accountPage(pathname)?.label ?? "Praxis LS"}</span>
          </Link>
          <div className="tools">
            <NotificationBell />
            <button type="button" className="btn ghost icon" aria-label="Your account" onClick={() => setMe(true)}>
              <PersonAvatar user={u} size={32} />
            </button>
          </div>
        </div>
        {here.area && here.area.pages.length > 1 && (
          <nav aria-label={here.area.label}>
            <AreaTabs area={here.area} pathname={pathname} />
          </nav>
        )}
      </header>
      {page}
      <nav className="phone bottombar" aria-label="Main">
        {bottom.map((a) => {
          const Icon = a.icon;
          const on = here.area?.key === a.key;
          return (
            <NavLink key={a.key} to={a.pages[0].to} className={() => (on ? "active" : "")} aria-current={on ? "page" : undefined}>
              <Icon size={22} strokeWidth={1.6} aria-hidden="true" />
              <span>{a.label}</span>
            </NavLink>
          );
        })}
        <button type="button" aria-haspopup="dialog" aria-expanded={more} className={inMore ? "active" : undefined} onClick={() => setMore(true)}>
          <Menu size={22} strokeWidth={1.6} aria-hidden="true" style={inMore ? { color: "var(--accent-ink)" } : undefined} />
          <span style={inMore ? { color: "var(--ink)" } : undefined}>More</span>
        </button>
      </nav>

      {more && (
        <Modal title="More" onClose={() => setMore(false)}>
          <div className="sheet-list">
            {rest.map((a) => (
              <div key={a.key}>
                <div className="group-name">{a.label}</div>
                {a.pages.map((p) => {
                  const Icon = p.icon;
                  const on = pageMatches(p, pathname);
                  return (
                    <Link key={p.to} to={p.to} className={on ? "active" : undefined} aria-current={on ? "page" : undefined}>
                      <Icon size={20} strokeWidth={1.6} aria-hidden="true" />
                      {p.label}
                    </Link>
                  );
                })}
              </div>
            ))}
          </div>
        </Modal>
      )}

      {me && (
        <Modal title="Your Account" onClose={() => setMe(false)}>
          <div className="menu" style={{ position: "static", boxShadow: "none", border: "none", padding: 0 }}>
            <AccountBody onDone={() => setMe(false)} />
            <InstallRow />
          </div>
        </Modal>
      )}
    </>
  );
}

function InstallRow() {
  const { canInstall, install } = usePwa();
  if (!canInstall) return null;
  return (
    <button type="button" onClick={() => void install()}>
      <Download size={17} strokeWidth={1.7} aria-hidden="true" />
      Install App
    </button>
  );
}

/* ── A new version is ready ───────────────────────────────────────────────── */

function UpdateNotice() {
  const { needRefresh, reload, dismissUpdate } = usePwa();
  if (!needRefresh) return null;
  return (
    <div className="notice" role="status">
      <BellRing size={16} aria-hidden="true" />
      <span>A new version is ready.</span>
      <button type="button" className="btn primary sm" onClick={reload}>
        <RefreshCw size={15} aria-hidden="true" />
        Reload
      </button>
      <button type="button" className="btn ghost sm" style={{ color: "#fff" }} onClick={dismissUpdate}>
        Later
      </button>
    </div>
  );
}
