/**
 * The Audit Log's Action column, in English and French (USR-12, 10/12/2026).
 *
 * `humanize()` (audit-humanize.ts) writes a sentence about YOUR OWN action,
 * "You signed in", because the Control Tower's Recent Activity only shows the
 * reader's rows. The Audit Log shows everyone's, with the person in its own
 * Who column, so it needs the predicate alone: "Signed in", "Created an
 * invoice". English is derived from humanize() so the two readers never
 * disagree; French has its own tables, because a French predicate cannot be
 * built by translating the English one word by word (gender, and the
 * nominal style a French log reads in: "Création d'une facture").
 *
 * Nothing here returns the raw action key. An action neither table knows
 * still reads as words, with the key's last segment spelled out.
 */
import { humanize, recordNounEn } from "@/lib/audit-humanize";
import type { AuditFeedRow } from "@/features/dashboard/use-my-audit-feed";

type Row = {
  action: string;
  entity_ref?: string | null;
  metadata?: Record<string, unknown> | null;
};

/** "You changed your password" becomes "Changed their password". */
export function auditActionEn(row: Row): string {
  const { text } = humanize({
    ledger_id: 0,
    created_at: "",
    module_key: null,
    is_sensitive: false,
    actor_name_snapshot: null,
    metadata: row.metadata ?? null,
    action: row.action,
    entity_ref: row.entity_ref ?? null,
  } as AuditFeedRow);
  let s = text.replace(/^You /, "").replace(/^Your /, "Their ");
  s = s.replace(/\byour\b/g, "their");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ── French ───────────────────────────────────────────────────────────────

const SPECIALS_FR: Record<string, string> = {
  "milestone.instantiated": "Mise en place des jalons d'un dossier",
  "auth.login_succeeded": "Connexion",
  "auth.login_failed": "Échec de connexion",
  "auth.logged_out": "Déconnexion",
  "app_user.logged_out": "Déconnexion",
  "auth.password_reset_requested": "Demande de réinitialisation du mot de passe",
  "app_user.password_reset_requested": "Demande de réinitialisation du mot de passe",
  "auth.password_reset_completed": "Réinitialisation du mot de passe",
  "app_user.password_reset_completed": "Réinitialisation du mot de passe",
  "app_user.password_set": "Changement de mot de passe",
  "auth.2fa_enabled": "Activation de la double authentification",
  "app_user.2fa_enabled": "Activation de la double authentification",
  "auth.2fa_disabled": "Désactivation de la double authentification",
  "app_user.2fa_disabled": "Désactivation de la double authentification",
  "app_user.passkey.registered": "Ajout d'une clé d'accès",
  "app_user.passkey.removed": "Suppression d'une clé d'accès",
  "app_user.quick_pin.set": "Création du code PIN rapide",
  "app_user.quick_pin.changed": "Changement du code PIN rapide",
  "app_user.quick_pin.removed": "Désactivation du code PIN rapide",
  "app_user.quick_pin.locked_out": "Code PIN rapide désactivé après trop d'essais",
  "attendance.clocked_in": "Pointage d'arrivée",
  "attendance.clocked_out": "Pointage de départ",
  "attendance.offsite_clock_in": "Pointage d'arrivée hors site",
  "comms.message_posted": "Envoi d'un message",
  "comms.certified_export": "Export d'une conversation",
  "permission.changed": "Modification des droits d'un rôle",
  "permission.updated": "Modification des droits d'un rôle",
  "role.changed": "Modification d'un rôle",
  "user.capability.changed": "Modification des capacités d'un utilisateur",
  "field_visibility.changed": "Modification de la visibilité des champs",
  "capability.assigned": "Attribution d'une capacité",
  "capability.revoked": "Retrait d'une capacité",
  "access_review.created": "Lancement d'une revue des accès",
  "access_review.completed": "Clôture d'une revue des accès",
  "access_review.entry.decided": "Décision sur une ligne de revue des accès",
  "audit_ledger.restored": "Restauration d'un élément supprimé",
  "soft_delete.restored": "Restauration d'un élément supprimé",
  "soft_delete.restore_requested": "Demande de restauration",
  "vacancy.applicant_added": "Ajout d'un candidat à une offre",
  "vacancy.applicant_updated": "Modification d'un candidat",
  employee_provisioned: "Embauche d'un candidat",
  "client.converted_from_supplier": "Conversion d'un fournisseur en client",
  "supplier.converted_from_client": "Conversion d'un client en fournisseur",
};

/** The action, as the noun a French log uses for it. */
const VERB_FR: Record<string, string> = {
  create: "Création",
  created: "Création",
  post: "Comptabilisation",
  posted: "Comptabilisation",
  update: "Modification",
  updated: "Modification",
  edit: "Modification",
  edited: "Modification",
  changed: "Modification",
  archive: "Archivage",
  archived: "Archivage",
  delete: "Suppression",
  deleted: "Suppression",
  removed: "Suppression",
  restore: "Restauration",
  restored: "Restauration",
  approve: "Approbation",
  approved: "Approbation",
  reject: "Rejet",
  rejected: "Rejet",
  send: "Envoi",
  sent: "Envoi",
  export: "Export",
  exported: "Export",
  grant: "Attribution",
  granted: "Attribution",
  revoke: "Révocation",
  revoked: "Révocation",
  view: "Consultation",
  viewed: "Consultation",
  login: "Connexion",
  logout: "Déconnexion",
  paid: "Paiement",
  received: "Réception",
  refunded: "Remboursement",
  locked: "Verrouillage",
  unlocked: "Déverrouillage",
  activated: "Activation",
  deactivated: "Désactivation",
  signed_off: "Validation",
  published: "Publication",
  triaged: "Tri",
  converted: "Conversion",
  verified: "Vérification",
  blocked: "Blocage",
  unblocked: "Déblocage",
  submitted: "Soumission",
  cancelled: "Annulation",
  canceled: "Annulation",
  closed: "Clôture",
  reopened: "Réouverture",
  assigned: "Affectation",
  uploaded: "Dépôt",
  signed: "Signature",
  certified: "Certification",
  imported: "Import",
  generated: "Génération",
  issued: "Émission",
  reversed: "Contrepassation",
};

/** The record, with its article: "une facture", "un client". */
const NOUN_FR: Record<string, string> = {
  final_invoice: "une facture",
  proforma: "une proforma",
  invoice: "une facture",
  sales_order: "une commande",
  purchase_order: "un bon de commande",
  purchase_request: "une demande d'achat",
  role: "un rôle",
  iam_role: "un rôle",
  permission: "un droit",
  app_user: "un utilisateur",
  user: "un utilisateur",
  dossier: "un dossier",
  vehicle: "un véhicule",
  driver: "un chauffeur",
  journal_entry: "une écriture",
  payment: "un paiement",
  receipt: "un encaissement",
  client: "un client",
  client_master: "un client",
  lead: "un prospect",
  quote: "une cotation",
  quotation: "une cotation",
  proposal: "une proposition",
  opportunity: "une opportunité",
  meeting: "une réunion",
  campaign: "une campagne",
  supplier: "un fournisseur",
  supplier_master: "un fournisseur",
  supplier_invoice: "une facture fournisseur",
  employee: "un employé",
  attendance: "un pointage",
  work_site: "un site de travail",
  costing: "une étude de coûts",
  credit_note: "un avoir",
  soft_delete: "un élément supprimé",
  access_review: "une revue des accès",
  setting: "un paramètre",
  numbering: "une numérotation",
  entity: "une entité",
  corporate_entity: "une entité",
  vacancy: "une offre d'emploi",
  capability: "une capacité",
  work_order: "un ordre de travail",
  hr_contract: "un contrat de travail",
  training: "une formation",
  incident: "un incident",
  equipment: "un équipement",
  inventory: "un stock",
  fleet_dispatch: "une affectation de flotte",
  ai_feature: "une fonction IA",
  ai_budget: "un budget IA",
  comms_message: "un message",
  comms_group: "un canal",
  channel: "un canal",
  fx: "un taux de change",
  account: "un compte",
  treasury_account: "un compte de trésorerie",
  tax_code: "un code de taxe",
  workflow: "un circuit d'approbation",
  approval: "une approbation",
  document: "un document",
  document_vault: "un document",
  document_signature: "une signature",
  compliance_flag: "une alerte de conformité",
  task: "une tâche",
  milestone: "un jalon",
  period: "une période",
  payroll_run: "une paie",
};

/** "une facture" becomes "d'une facture"; anything else takes "de". */
function ofNoun(noun: string): string {
  if (/^une? /.test(noun)) return `d'${noun}`;
  return /^[aeiouéèêh]/i.test(noun) ? `d'${noun}` : `de ${noun}`;
}

function refType(entityRef: string | null | undefined): string | null {
  if (!entityRef) return null;
  const i = entityRef.indexOf(":");
  return i > 0 ? entityRef.slice(0, i).toLowerCase() : null;
}

export function auditActionFr(row: Row): string {
  const action = String(row.action || "").trim();
  if (action.startsWith("godmode.")) return "Action sensible de la plateforme";
  if (SPECIALS_FR[action]) return SPECIALS_FR[action];

  const parts = action.split(".").filter(Boolean);
  const last = (parts[parts.length - 1] || "").toLowerCase();
  const mid = parts.length >= 2 ? parts[parts.length - 2].toLowerCase() : null;
  const noun = NOUN_FR[refType(row.entity_ref) || ""] || (mid ? NOUN_FR[mid] : null) || null;

  const verb = VERB_FR[last];
  if (verb) return noun ? `${verb} ${ofNoun(noun)}` : verb;

  // "<field>_changed" and "<object>_<verb>ed": the verb is the second half.
  const split = /^([a-z][a-z_]*?)_([a-z]+)$/.exec(last);
  if (split && VERB_FR[split[2]]) {
    const v = VERB_FR[split[2]];
    return noun ? `${v} ${ofNoun(noun)}` : v;
  }

  const spelled = last.replace(/_/g, " ");
  return noun ? `Opération sur ${noun} (${spelled})` : `Opération (${spelled || action})`;
}

export function auditAction(row: Row, lang: string): string {
  return lang.startsWith("fr") ? auditActionFr(row) : auditActionEn(row);
}

/** The record's kind, when the server could not name the record itself. */
export function auditRecordNoun(entityRef: string | null | undefined, lang: string): string | null {
  const t = refType(entityRef);
  if (!t) return null;
  if (lang.startsWith("fr")) {
    const n = NOUN_FR[t];
    return n ? n.replace(/^une? /, "").replace(/^./, (c) => c.toUpperCase()) : null;
  }
  const known = recordNounEn(t);
  if (known) return known;
  const spelled = t.replace(/_/g, " ");
  return spelled.charAt(0).toUpperCase() + spelled.slice(1);
}

/**
 * The Who column. A row with no person behind it (a nightly job, an automatic
 * step) is the system's own and says so; "Someone" is kept for a person whose
 * name the reader is not shown. The screen translates the two words; a name is shown as it is.
 */
export function auditWho(row: {
  actor_user_id?: string | null;
  actor_name?: string | null;
  actor_name_snapshot?: string | null;
}): string {
  return row.actor_name || row.actor_name_snapshot || (row.actor_user_id ? "Someone" : "System");
}
