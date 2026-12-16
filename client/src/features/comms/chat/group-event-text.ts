/**
 * The words of a group's grey change lines (owner, 16 Dec 2026: "JBS Praxis
 * added Joel Efala"). One sentence per change, naming who did it and to whom.
 * The reader is "You", the way every messaging app writes it, so a line about
 * yourself reads naturally.
 */
import { tr, tv } from "@/lib/i18n";
import type { GroupEvent } from "@/lib/smartcomm-api";

export function groupEventText(e: GroupEvent, meId: string | null | undefined): string {
  const mine = (id?: string | null) => !!meId && !!id && id === meId;
  const actorIsMe = mine(e.actor_user_id);
  const subjectIsMe = mine(e.subject_user_id);
  const actor = e.actor_name || tr("Someone");
  const subject = e.subject_name || tr("someone");
  switch (e.kind) {
    case "CREATED":
      return actorIsMe ? tr("You created this group") : tv("{{actor}} created this group", { actor });
    case "MEMBER_ADDED":
      if (actorIsMe) return tv("You added {{subject}}", { subject });
      if (subjectIsMe) return tv("{{actor}} added you", { actor });
      return tv("{{actor}} added {{subject}}", { actor, subject });
    case "MEMBER_REMOVED":
      if (actorIsMe) return tv("You removed {{subject}}", { subject });
      if (subjectIsMe) return tv("{{actor}} removed you", { actor });
      return tv("{{actor}} removed {{subject}}", { actor, subject });
    case "MEMBER_LEFT":
      return subjectIsMe || actorIsMe ? tr("You left") : tv("{{subject}} left", { subject: e.subject_name || actor });
    case "ADMIN_GRANTED":
      if (subjectIsMe) return tr("You are now an admin");
      return tv("{{subject}} is now an admin", { subject });
    case "ADMIN_REVOKED":
      if (subjectIsMe) return tr("You are no longer an admin");
      return tv("{{subject}} is no longer an admin", { subject });
    case "OWNER_HANDED":
      if (subjectIsMe) return tr("You now own this group");
      return tv("{{subject}} now owns this group", { subject });
    case "RENAMED":
      return actorIsMe
        ? tv("You renamed the group to {{name}}", { name: e.detail?.name || "" })
        : tv("{{actor}} renamed the group to {{name}}", { actor, name: e.detail?.name || "" });
    case "DESCRIPTION_CHANGED":
      if (e.detail?.cleared) {
        return actorIsMe ? tr("You removed the group description") : tv("{{actor}} removed the group description", { actor });
      }
      return actorIsMe ? tr("You changed the group description") : tv("{{actor}} changed the group description", { actor });
    case "PHOTO_CHANGED":
      return actorIsMe ? tr("You changed the group photo") : tv("{{actor}} changed the group photo", { actor });
    case "PHOTO_REMOVED":
      return actorIsMe ? tr("You removed the group photo") : tv("{{actor}} removed the group photo", { actor });
    default:
      return tr("The group was changed");
  }
}
