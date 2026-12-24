/**
 * A staff member's face and profile (platform migration 0131).
 *
 * PersonAvatar  the photo, or the initials while there is none.
 * ProfileModal  the one form for a profile: photo, name, job title, phone,
 *               WhatsApp, address and time zone. Yours from the account menu;
 *               anyone's from Users when you hold users.write, which also
 *               shows role and status there.
 */
import { useMemo, useState, type ReactNode } from "react";
import type { PlatformUser } from "@/lib/types";
import { initials } from "@/lib/format";
import {
  PROFILE_LIMITS,
  clearMyAvatar,
  clearUserAvatar,
  setMe,
  timeZones,
  updateMyProfile,
  updateUserProfile,
  uploadAvatar,
  useMe,
  useMyProfileEditor,
  closeMyProfile,
  usePhoto,
  type ProfilePatch,
} from "@/lib/profile";
import { session } from "@/lib/api";
import { Button, Field, Modal } from "@/components/ui";
import { Select } from "@/components/ui/select";
import { AvatarUpload } from "@/components/ui/file-upload";
import { useToast } from "@/components/Toast";

export function PersonAvatar({ user, size }: { user: PlatformUser | null | undefined; size?: number }) {
  const url = usePhoto(user);
  const style = size ? { width: size, height: size, fontSize: Math.round(size * 0.36) } : undefined;
  return (
    <span className="avatar" aria-hidden="true" style={{ ...style, overflow: "hidden", padding: url ? 0 : undefined }}>
      {url ? (
        <img src={url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      ) : (
        initials(user?.full_name, user?.email)
      )}
    </span>
  );
}

/* ── Your own profile, from the account menu ───────────────────────────── */

/** Rendered once by the frame, so the window is not inside the menu that opened it. */
export function ProfileEditorHost() {
  const open = useMyProfileEditor();
  const me = useMe();
  if (!open || !me) return null;
  return <ProfileModal user={me} onClose={closeMyProfile} onSaved={() => {}} />;
}

const orNull = (v: string) => (v.trim() ? v.trim() : null);

/**
 * Edit a profile. `admin` carries the role list and switches on Role and
 * Active, which only an Edit from Users (users.write) may change.
 */
export function ProfileModal({
  user,
  onClose,
  onSaved,
  admin,
  extra,
}: {
  user: PlatformUser;
  onClose: () => void;
  onSaved: (u: PlatformUser) => void;
  admin?: { roleCodes: string[] };
  /** Anything the caller adds under the profile fields. */
  extra?: ReactNode;
}) {
  const { toast, fail } = useToast();
  const self = user.platform_user_id === session.user?.platform_user_id;
  const [row, setRow] = useState<PlatformUser>(user);
  const [name, setName] = useState(user.full_name || "");
  const [title, setTitle] = useState(user.job_title || "");
  const [phone, setPhone] = useState(user.phone || "");
  const [whatsapp, setWhatsapp] = useState(user.whatsapp || "");
  const [address, setAddress] = useState(user.address || "");
  const [zone, setZone] = useState(user.time_zone || "");
  const [role, setRole] = useState(user.role);
  const [active, setActive] = useState(user.is_active !== false);
  const [busy, setBusy] = useState(false);
  const zones = useMemo(() => timeZones(), []);
  const photo = usePhoto(row);

  const photoSaved = (u: PlatformUser) => {
    setRow(u);
    setMe(u);
    onSaved(u);
  };

  async function save() {
    setBusy(true);
    const body: ProfilePatch = {
      full_name: name.trim(),
      job_title: orNull(title),
      phone: orNull(phone),
      whatsapp: orNull(whatsapp),
      address: orNull(address),
      time_zone: orNull(zone),
    };
    try {
      const saved = admin
        ? await updateUserProfile(user.platform_user_id, { ...body, role, is_active: active })
        : await updateMyProfile(body);
      if (admin && self) setMe(saved);
      toast(self ? "Profile saved" : "User updated");
      onSaved(saved);
      onClose();
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={self ? "Your Profile" : `Edit ${user.full_name || user.email}`}
      onClose={onClose}
      maxWidth={560}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={save} loading={busy} disabled={!name.trim()}>Save</Button>
        </>
      }
    >
      <div className="stack" style={{ gap: 13 }}>
        <AvatarUpload<PlatformUser>
          current={photo}
          fallback={initials(row.full_name, row.email)}
          name={row.full_name || row.email}
          upload={(file, onProgress) => uploadAvatar(user.platform_user_id, file, onProgress)}
          onUploaded={photoSaved}
          onRemove={
            row.has_avatar
              ? () => (self ? clearMyAvatar() : clearUserAvatar(user.platform_user_id)).then(photoSaved)
              : undefined
          }
        />
        <div className="muted" style={{ fontSize: 13, overflowWrap: "anywhere" }}>{user.email}</div>
        <Field label="Full Name">
          <input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        </Field>
        <Field label="Job Title" hint="Shown under the name across the console, in place of the role.">
          <input
            value={title}
            maxLength={PROFILE_LIMITS.JOB_TITLE_MAX}
            placeholder="Managing Partner"
            onChange={(e) => setTitle(e.target.value)}
            autoComplete="organization-title"
          />
        </Field>
        <div className="cols2">
          <Field label="Phone">
            <input
              type="tel"
              value={phone}
              maxLength={PROFILE_LIMITS.PHONE_MAX}
              placeholder="+237 6 00 00 00 00"
              onChange={(e) => setPhone(e.target.value)}
              autoComplete="tel"
            />
          </Field>
          <Field label="WhatsApp">
            <input
              type="tel"
              value={whatsapp}
              maxLength={PROFILE_LIMITS.PHONE_MAX}
              placeholder="+237 6 00 00 00 00"
              onChange={(e) => setWhatsapp(e.target.value)}
            />
          </Field>
        </div>
        <Field label="Address">
          <textarea
            rows={2}
            value={address}
            maxLength={PROFILE_LIMITS.ADDRESS_MAX}
            onChange={(e) => setAddress(e.target.value)}
            autoComplete="street-address"
          />
        </Field>
        <Field label="Time Zone">
          <Select value={zone} onChange={(e) => setZone(e.target.value)}>
            <option value="">Not Set</option>
            {zone && !zones.includes(zone) && <option value={zone}>{zone}</option>}
            {zones.map((z) => (
              <option key={z} value={z}>{z.replace(/_/g, " ")}</option>
            ))}
          </Select>
        </Field>
        {admin && (
          <>
            <Field label="Role">
              <Select value={role} onChange={(e) => setRole(e.target.value)}>
                {(admin.roleCodes.length ? admin.roleCodes : [role]).map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </Select>
            </Field>
            <label className="row" style={{ gap: 8, alignItems: "center" }}>
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active
            </label>
          </>
        )}
        {extra}
      </div>
    </Modal>
  );
}
