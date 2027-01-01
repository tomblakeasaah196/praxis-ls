/**
 * Smart Comms API — the internal corporate team chat (auditable). Channels are
 * `comms_group`s (DEPARTMENT / PROJECT / DOSSIER / DIRECT / CLIENT) with
 * messages, members, unread + pin.
 */
import { tenant, uploadFile, tenantObjectUrl, tenantBlob, download } from "./api-client";
import type { ChatGroupCall, GroupCallView, GroupRing } from "./group-call-api";

export type ChannelKind =
  "DEPARTMENT" | "PROJECT" | "DOSSIER" | "DIRECT" | "CLIENT" | "AUDITOR";

/** What a chat attachment points at. See migration 13794. */
export type AttachmentKind = "VAULT" | "MEDIA" | "ERP" | "CALL" | "TASK";
export type MediaKind = "IMAGE" | "AUDIO" | "VIDEO";
export type TranscriptStatus = "NONE" | "PENDING" | "DONE" | "FAILED" | "UNAVAILABLE";
/** Every kind of record the app's search knows, as the server names it: "TRANSIT_ORDER" (smartcomm.erp.service.js). */
export type ErpKind = string;

/**
 * A record card, resolved LIVE against the reader.
 *
 * `redacted` is the half that matters: a member who lacks view on the record's
 * module gets the reference the sender saw and nothing with a number in it.
 * Render it as a restricted card, never as a missing one — the message still
 * happened. See src/modules/smartcomm/smartcomm.erp.service.js.
 */
export type ErpCard = {
  kind: ErpKind;
  id: string;
  ref: string | null;
  title: string | null;
  /** Of the few kinds that are named in both languages. */
  title_fr?: string | null;
  subtitle: string | null;
  status: string | null;
  amount: number | null;
  currency: string | null;
  /** ISO on the wire, as everywhere. Render with dateDmy / dateFmt. */
  date: string | null;
  url: string | null;
  redacted: boolean;
};

/**
 * A task's card, resolved LIVE for the reader like the record card above
 * (src/modules/dashboard/workspace/task-card.js). `redacted` keeps the title
 * the reader was told and nothing else: it was given to somebody else since.
 */
export type TaskCard = {
  task_id: string | null;
  title: string | null;
  status?: "TO_DO" | "IN_PROGRESS" | "IN_REVIEW" | "DONE" | "CANCELLED";
  priority?: "LOW" | "NORMAL" | "HIGH" | "URGENT";
  /** An instant on the wire, shown on the company's clock (`time_zone`). */
  due_at?: string | null;
  time_zone?: string | null;
  assignee_id?: string | null;
  assignee_name?: string | null;
  /** Asked of a team and nobody's yet: the reader may take it from here. */
  can_take?: boolean;
  /** How many people Praxis asked; 0 for a task a person gave. */
  asked?: number;
  /** What an automatic task says about its record, worth reading before opening it. */
  facts?: { service: { en: string; fr: string } | null; route: string | null; contact: string | null; phone: string | null } | null;
  /** The operations file it is on, and its client. */
  file?: string | null;
  client?: string | null;
  gone: boolean;
  redacted: boolean;
  url: string | null;
};

export type CommAttachment = {
  attachment_id?: string;
  message_id?: string;
  attachment_kind: AttachmentKind;
  filename?: string | null;
  content_type?: string | null;
  size_bytes?: number | null;
  /* VAULT */
  vault_id?: string | null;
  /* MEDIA — flattened from comms_media by the thread query */
  media_id?: string | null;
  media_kind?: MediaKind | null;
  width?: number | null;
  height?: number | null;
  duration_ms?: number | null;
  waveform?: number[] | null;
  is_voice_note?: boolean | null;
  transcript?: string | null;
  transcript_status?: TranscriptStatus | null;
  original_name?: string | null;
  promoted_vault_id?: string | null;
  /* ERP */
  erp_kind?: ErpKind | null;
  erp_id?: string | null;
  erp_label?: string | null;
  erp_card?: ErpCard | null;
  /* CALL — the summary card a caller posts. The card is resolved at read time
     (like an ERP reference), so a regenerated draft shows its current words. */
  call_id?: string | null;
  call_card?: CallCard | null;
  /* TASK: under a message that gives, changes or finishes a task */
  task_id?: string | null;
  task_card?: TaskCard | null;
};

/** What `POST /channels/:id/media` hands back, and what the composer echoes
 *  into `postMessage`. */
export type UploadedAttachment = {
  attachment_kind: "VAULT" | "MEDIA";
  vault_id?: string;
  media_id?: string;
  kind?: MediaKind;
  filename?: string | null;
  content_type?: string;
  size_bytes?: number;
  width?: number | null;
  height?: number | null;
  duration_ms?: number | null;
  waveform?: number[] | null;
  is_voice_note?: boolean;
  transcript_status?: TranscriptStatus;
};

/** An ERP reference, as the composer stages it before the message is sent. */
export type ErpAttachment = {
  attachment_kind: "ERP";
  erp_kind: ErpKind;
  erp_id: string;
  erp_label?: string | null;
};

export type PostedAttachment = UploadedAttachment | ErpAttachment;

/**
 * A link's preview card, resolved from the tenant's own cache.
 *
 * `image_src` is NEVER a third-party URL — it is our `/smartcomm/links/image`
 * route keyed on the link's hash, and it must be fetched with a token (so it
 * arrives as a blob through `linkImageObjectUrl`, like every other gated file in
 * this module). A `<img src="https://them.example/open.gif">` inside a chat bubble
 * hands the reader's IP, cookies and user agent to the site they only read a link
 * to, which is a tracking pixel in a work product.
 *
 * `state` is the difference between three quiet things and one loud one:
 * `OK` renders a card, `EMPTY`/`UNREACHABLE`/`PENDING` render the link alone, and
 * `REFUSED` renders the link alone forever. None of them is an error to show the
 * user: the message arrived, the URL is right there, and a card is a courtesy from
 * a third-party website rather than a promise this product made.
 */
export type LinkPreviewState = "PENDING" | "OK" | "EMPTY" | "UNREACHABLE" | "REFUSED";
export type LinkMediaKind = "YOUTUBE" | "VIMEO" | "LOOM" | "MAPS";
export type LinkPreview = {
  url: string;
  state: LinkPreviewState;
  title: string | null;
  description: string | null;
  site_name: string | null;
  image_src: string | null;
  icon_src: string | null;
  /** The cache key of THIS link — the only thing a client may hand the image
   *  route. null when the card has no pictures at all, which is the cue for the
   *  bubble not to try. */
  link_hash?: string | null;
  media: { kind: LinkMediaKind; id: string; open_url: string; duration?: number | null; author?: string | null } | null;
  fetched_at: string | null;
  stale: boolean;
};

/** The thread read's link block: one card per distinct URL, referenced by id. */
export type ThreadLinks = Record<string, LinkPreview>;

export type CommMessage = {
  message_id: string;
  group_id: string;
  sender_user_id?: string | null;
  body?: string | null;
  /** Written by Praxis in the sender's name (15780): said to each reader in
   *  their own language, and marked "Automatic message". Null once edited. */
  auto?: { kind: string } | null;
  /**
   * Channel-list preview flags, present on `Channel.last_message` only.
   *
   * The list row used to read `body` alone, which is NULL for every media-only
   * message — so a voice note left the preview saying "No messages yet". These
   * say what the message carries instead, and the row renders accordingly. The
   * thread read does not send them: there the attachments themselves arrive.
   */
  attachment_count?: number | null;
  has_voice_note?: boolean | null;
  has_erp?: boolean | null;
  first_media_kind?: MediaKind | null;
  media_vault_id?: string | null;
  reply_to_message_id?: string | null;
  /** What this reply quotes, on the thread read: drawn when the quoted message
   *  is older than the pages held, and a tap opens it (16 Dec 2026). */
  reply_to?: ReplyPreview | null;
  edited_at?: string | null;
  deleted_at?: string | null;
  /**
   * The ticks on the reader's OWN messages, derived on the server from every
   * other member's delivered and read watermarks (15030). Absent on other
   * people's messages. A group is DELIVERED/READ only when every member is.
   */
  delivery?: "SENT" | "DELIVERED" | "READ" | null;
  created_at?: string | null;
  /** The sender's id for an optimistic send; a retry with it is the same message. */
  client_ref?: string | null;
  /** The sender's name, from the server (thread read, and a list row's last
   *  message): the colleague list is one page and cannot name everyone. */
  sender_name?: string | null;
  /** Present on the thread read; absent on the bare row a post returns. */
  attachments?: CommAttachment[];
  reactions?: { emoji: string; count: number; users?: string[] }[];
  starred_by_me?: boolean;
  /**
   * The URLs in this bubble, in reading order, on the thread read only.
   *
   * Ids rather than cards, because `ThreadLinks` holds the card once. A link
   * quoted nine times in one channel is nine pointers to one preview — the same
   * shape the ERP attachments use, where the reference is stored and the card is
   * resolved per read against the reader.
   */
  link_urls?: string[];
  /** This message names the reader, by name or through @all. */
  mentions_me?: boolean;
};

/** The message a reply quotes, as the thread read carries it. */
export type ReplyPreview = {
  message_id: string;
  body: string | null;
  deleted: boolean;
  sender_user_id?: string | null;
  sender_name?: string | null;
  has_attachment: boolean;
  attachment_kind?: MediaKind | null;
};

/** One change to a group, drawn as a grey line in its thread (15400). */
export type GroupEventKind =
  | "CREATED"
  | "MEMBER_ADDED"
  | "MEMBER_REMOVED"
  | "MEMBER_LEFT"
  | "ADMIN_GRANTED"
  | "ADMIN_REVOKED"
  | "OWNER_HANDED"
  | "RENAMED"
  | "DESCRIPTION_CHANGED"
  | "PHOTO_CHANGED"
  | "PHOTO_REMOVED";
export type GroupEvent = {
  event_id: string;
  group_id: string;
  kind: GroupEventKind;
  actor_user_id?: string | null;
  subject_user_id?: string | null;
  actor_name?: string | null;
  subject_name?: string | null;
  detail?: { name?: string; from?: string; cleared?: boolean } | null;
  created_at: string;
};

/** A call, as the chat list and the thread need it: who rang whom, and how it ended. */
export type ChatCall = {
  call_id: string;
  /** Absent from an older server, which knows only calls of two people. */
  kind?: "DIRECT" | "GROUP";
  /** A group's: everybody who was asked, and when they came in, if they did. */
  people?: { user_id: string; name: string | null; avatar_ref?: string | null; joined_at?: string | null }[];
  caller_id: string;
  /** Null for a group: it is nobody's in particular. */
  callee_id: string | null;
  status: "RINGING" | "IN_CALL" | "ENDED" | "NO_ANSWER" | "CANCELLED" | "DECLINED" | "BUSY" | "FAILED";
  duration_seconds?: number | null;
  /** Why it ended: a lost connection reads differently from a hang-up. */
  end_reason?: string | null;
  started_at: string;
  connected_at?: string | null;
  ended_at?: string | null;
};

/** Message Info: one other member's receipt for a message the reader sent. */
export type MessageReceipt = {
  user_id: string;
  full_name?: string | null;
  avatar_ref?: string | null;
  delivered: boolean;
  read: boolean;
  /** Null with `delivered` true for a receipt from before times were kept. */
  delivered_at?: string | null;
  read_at?: string | null;
};

export type Channel = {
  group_id: string;
  name: string;
  kind?: ChannelKind | null;
  dossier_id?: string | null;
  created_at?: string | null;
  is_pinned?: boolean;
  unread?: number;
  member_count?: number;
  last_message?: CommMessage | null;
  /** The newest call in this conversation, if any: the list previews it when
   *  it is newer than the last message ("Missed voice call"). */
  last_call?: ChatCall | null;
  /** The group call going on here now, and this reader's own place in it. */
  group_call?: ChatGroupCall | null;
  /** The newer of the last message and the last call: what the list sorts by. */
  last_activity_at?: string | null;
  /** Calls to the reader that nobody answered since they last read; also in `unread`. */
  missed_calls?: number;
  /** An unread message here names the reader: the list's @ marker. */
  mention_unread?: boolean;
  /** The reader's read watermark: what was new when the thread opened. */
  last_read_at?: string | null;
  /** The other member's user id — DIRECT channels only. The dial target key. */
  partner_user_id?: string | null;
  /** The other member's name — DIRECT channels only. What the conversation is
   *  called for the person looking at it (features/comms/channel-title.ts). */
  partner_name?: string | null;
  /** The other member's uploaded profile photo (/media URL) — DIRECT channels only. */
  partner_avatar_ref?: string | null;
  /** The other member's last presence beat — DIRECT channels only. Render
   *  day-first under the name when they are offline (see presence.ts). */
  partner_last_seen_at?: string | null;
  /** This row's place in the list's order, as the server wrote it. Passed back
   *  as `after` it starts the next page after this row (channel-pages.ts). */
  list_cursor?: string | null;
  /** One channel's read only: the reader's place in it. `can_manage` is the
   *  server's answer to "may I rename this group and change who is in it"
   *  (the person who made it), by the rule the writes enforce. */
  my_role?: "OWNER" | "ADMIN" | "MEMBER" | null;
  can_manage?: boolean;
  /** Making and unmaking admins: the group's owner alone (16 Dec 2026). */
  can_manage_admins?: boolean;
  created_by?: string | null;
  updated_at?: string | null;
  /** The creator by name, for Group Info's "Created by". */
  created_by_name?: string | null;
  /** The group's description (stored as `topic`). */
  topic?: string | null;
  /** The group photo, a /media URL. Null draws initials. */
  avatar_ref?: string | null;
  /** An auditor's conversation (kind AUDITOR, SET-19): true once the auditor's
   *  access has ended, which makes it read only. Null for any other kind. */
  auditor_ended?: boolean | null;
  /** The auditor's last day of access, ISO. */
  auditor_until?: string | null;
};

/** One person in a conversation, for the conversation menu. */
export type ChannelMember = {
  user_id: string;
  full_name?: string | null;
  email?: string | null;
  avatar_ref?: string | null;
  member_role?: "OWNER" | "ADMIN" | "MEMBER" | null;
  /** The person who made the group (its owner, whatever the role column says). */
  is_creator?: boolean;
};

export type Colleague = {
  user_id: string;
  full_name?: string | null;
  email: string;
  avatar_ref?: string | null;
  /** Last app-open / return-from-background / navigation beat (server-upserted).
   *  ISO on the wire; render day-first with the lastSeenText helper. The LIVE
   *  presence dot is the socket, not this timestamp. */
  last_seen_at?: string | null;
};

/* ── Outbound provider config (email) — set + live test ── */
export type CommsConfig = {
  email: {
    smtp_host: string | null;
    smtp_port: number;
    smtp_user: string | null;
    from: string | null;
    /** The display name sent with the From (`"Acme" <billing@...>`). */
    from_name?: string | null;
    reply_to: string | null;
    pass_set: boolean;
  };
};
export type TestResult = {
  ok: boolean;
  error?: string;
  status?: number;
} & Record<string, unknown>;

export const getCommsConfig = () => tenant<CommsConfig>("/smartcomm/config");
export const setEmailConfig = (body: {
  /** `null` clears the tenant's value (the deploy default applies again). */
  smtp_host?: string | null;
  smtp_port?: number | null;
  smtp_user?: string | null;
  smtp_pass?: string;
  from?: string | null;
  from_name?: string | null;
  reply_to?: string | null;
}) => tenant<CommsConfig>("/smartcomm/config/email", { method: "PUT", body });
export const testEmail = () =>
  tenant<TestResult>("/smartcomm/config/email/test", { method: "POST" });

/* ─────────────────────────────────────────────────────────────────────────
 * Mail-setup wizard probes (Comms → Setup guide).
 *   dnsCheckEmail — MX / SPF / DKIM verification for the From domain.
 *     ok: true = verified · false = definitively missing (suggested values
 *     attached) · null = couldn't check (wizard falls back to a self-check).
 *   testSendEmail — sends a REAL test message through the tenant's transport.
 * ──────────────────────────────────────────────────────────────────────── */

export type DnsRecordCheck = {
  ok: boolean | null;
  records?: { host: string; priority: number }[];
  record?: string | null;
  selector?: string | null;
  domain?: string;
  note?: string;
  suggest?: string[];
  hint?: string | null;
  error?: string | null;
};
export type DnsCheckResult = {
  domain: string;
  mx: DnsRecordCheck;
  spf: DnsRecordCheck;
  dkim: DnsRecordCheck;
  done: boolean;
  checked_at?: string;
};
export const dnsCheckEmail = (domain: string) =>
  tenant<DnsCheckResult>("/smartcomm/config/email/dns-check", {
    method: "POST",
    body: { domain },
  });
export const testSendEmail = (body: { to: string; purpose?: string }) =>
  tenant<TestResult & { to?: string; message_id?: string | null }>(
    "/smartcomm/config/email/test-send",
    { method: "POST", body },
  );

/**
 * The reader's conversations, newest activity first, one page at a time
 * (features/comms/channel-pages.ts). `after` is the `list_cursor` of the last
 * row already held; `q` searches every conversation by name, not only the ones
 * on screen. Without `limit` the server's page is 50.
 */
export const listChannels = (opts: { q?: string; after?: string | null; limit?: number } = {}) => {
  const p = new URLSearchParams();
  if (opts.limit) p.set("limit", String(opts.limit));
  if (opts.q && opts.q.trim()) p.set("q", opts.q.trim());
  if (opts.after) p.set("after", opts.after);
  const qs = p.toString();
  return tenant<Channel[]>(`/smartcomm/channels${qs ? `?${qs}` : ""}`);
};
export const getChannel = (id: string) =>
  tenant<Channel>(`/smartcomm/channels/${id}`);
export const createChannel = (body: {
  name: string;
  kind?: ChannelKind;
  member_ids?: string[];
  topic?: string;
}) => tenant<Channel>("/smartcomm/channels", { method: "POST", body });
/**
 * The thread, plus the previews its links have earned.
 *
 * `links` is optional and keyed by canonical URL rather than embedded per message,
 * so a client that predates the field ignores it and a thread with the same link
 * quoted nine times carries the card once. Absent means "this server has no
 * preview cache", which renders as plain links — the same thing a `REFUSED` or a
 * dead third party renders as, and the reason the bubble needs no version check.
 */
export type ThreadPage = {
  group_id: string;
  /** An older page exists. Absent from a server that predates paging: read as
   *  false, so nothing is offered that cannot be fetched. */
  has_more?: boolean;
  messages: CommMessage[];
  links?: ThreadLinks;
  /** The reader's own call-summary drafts in this conversation, newest
   *  first: pinned above the composer until sent or discarded. */
  pending_call_summaries?: PendingCallSummary[];
  /** The calls inside this page, oldest first, for the thread's call lines. */
  calls?: ChatCall[];
  /** The group's change lines inside this page, oldest first (15400). */
  events?: GroupEvent[];
};
/**
 * A page of the conversation: the latest, or with `beforeId` the page just
 * older than that message (the oldest one the reader holds). With `throughId`
 * the page reaches back to that message, however far, in one read: how the
 * thread opens a message it does not hold yet (16 Dec 2026).
 */
export const getThread = (id: string, opts: { beforeId?: string | null; throughId?: string | null } = {}) => {
  // `app`: this page can draw a group call among the messages.
  const p = new URLSearchParams({ app: String(CALL_APP) });
  if (opts.beforeId) p.set("before_id", opts.beforeId);
  if (opts.throughId) p.set("through_id", opts.throughId);
  return tenant<ThreadPage>(`/smartcomm/channels/${id}/messages?${p.toString()}`);
};
export const postMessage = (
  id: string,
  body: string,
  opts: { attachments?: PostedAttachment[]; reply_to?: string | null; client_ref?: string | null } = {},
) =>
  tenant<CommMessage>(`/smartcomm/channels/${id}/messages`, {
    method: "POST",
    body: {
      body,
      ...(opts.attachments && opts.attachments.length ? { attachments: opts.attachments } : {}),
      ...(opts.reply_to ? { reply_to: opts.reply_to } : {}),
      ...(opts.client_ref ? { client_ref: opts.client_ref } : {}),
    },
  });

/** Something in a corrected message the writer should look at before it goes. */
export type CleanUpCheck = {
  kind: "number" | "link" | "name" | "reference" | "meaning";
  value?: string;
};
/**
 * The message corrected: accents, spelling, grammar and clumsy words, in the
 * language it was written in. `text` is ready to send. When it is null, the
 * corrected message is in `draft` and `check` says what to look at first.
 */
export type CleanUpResult = {
  text: string | null;
  draft?: string | null;
  changed: boolean;
  check?: CleanUpCheck[];
};
/** It sends nothing: the composer does. */
export const cleanUpMessage = (channelId: string, text: string) =>
  tenant<CleanUpResult>(`/smartcomm/channels/${channelId}/clean-up`, {
    method: "POST",
    body: { text },
  });

/** Message Info: who has a message the reader sent, and who has read it. */
export const getMessageInfo = (messageId: string) =>
  tenant<{ message_id: string; created_at: string; members: MessageReceipt[] }>(
    `/smartcomm/messages/${messageId}/info`,
  );

export const editMessage = (messageId: string, body: string) =>
  tenant<CommMessage>(`/smartcomm/messages/${messageId}`, { method: "PATCH", body: { body } });
export const deleteMessage = (messageId: string) =>
  tenant<{ deleted: boolean }>(`/smartcomm/messages/${messageId}`, { method: "DELETE" });
export const react = (messageId: string, emoji: string) =>
  tenant<{ added: boolean; reactions: { emoji: string; count: number; users: string[] }[] }>(
    `/smartcomm/messages/${messageId}/react`,
    { method: "POST", body: { emoji } },
  );
export const star = (messageId: string) =>
  tenant<{ starred: boolean }>(`/smartcomm/messages/${messageId}/star`, { method: "POST" });

/* ── Attachments ──────────────────────────────────────────────────────────
 *
 * Two steps, deliberately. The bytes go up WHILE the person is still typing
 * (`uploadMedia`), and the message that carries them is posted afterwards with
 * the descriptors it got back. Uploading on send instead would mean a picture
 * appears in the bubble a second or two after the words, and the composer would
 * have nothing to show a progress bar for.
 */
export const uploadMedia = (
  channelId: string,
  file: File,
  fields: {
    is_voice_note?: boolean;
    duration_ms?: number;
    width?: number;
    height?: number;
    waveform?: number[];
  } = {},
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
) =>
  uploadFile<UploadedAttachment>(`/tenant/smartcomm/channels/${channelId}/media`, file, {
    field: "file",
    fields: {
      ...(fields.is_voice_note ? { is_voice_note: "true" } : {}),
      ...(fields.duration_ms != null ? { duration_ms: fields.duration_ms } : {}),
      ...(fields.width != null ? { width: fields.width } : {}),
      ...(fields.height != null ? { height: fields.height } : {}),
      // `fields` JSON-encodes an array for us, which is exactly the form the
      // multipart body needs — see uploadFile in api-client.
      ...(fields.waveform && fields.waveform.length ? { waveform: fields.waveform } : {}),
    },
    onProgress,
    signal,
  });

/**
 * The bytes of one attachment, as an object URL for an <img>/<audio>/<video>.
 *
 * NOT a URL under /media/<key>: that mount is unauthenticated with an
 * allow-list of public prefixes, and a private conversation's attachments are
 * the opposite of that. This read is membership-gated like every other read in
 * the module, which means it carries a Bearer token, which means it cannot be
 * an `src` attribute. The caller revokes — see `useObjectUrl`.
 */
export const mediaObjectUrl = (mediaId: string, signal?: AbortSignal) =>
  tenantObjectUrl(`/smartcomm/media/${mediaId}`, signal);

/** The same bytes, as a Blob, for a caller that has to inspect what arrived —
 *  see `features/comms/chat/clip-source.ts`. */
export const mediaBlob = (mediaId: string, signal?: AbortSignal) =>
  tenantBlob(`/smartcomm/media/${mediaId}`, signal);

/**
 * Ask the workspace's provider to transcribe one voice note.
 *
 * ON DEMAND, and that is the point: a clip is no longer sent to a vendor the
 * moment it is recorded, on the guess that someone will read it. This runs for
 * the one clip whose Transcribe button was pressed, the result is stored, and
 * the channel is told over realtime so nobody else pays for the same sentence.
 *
 * `UNAVAILABLE` comes back when the workspace configured no provider. That is
 * not an error and must not be rendered as one — it is the cue to offer the
 * reader's own browser instead (`features/comms/chat/browser-transcribe.ts`).
 */
export const transcribeMedia = (mediaId: string, language?: "en" | "fr") =>
  tenant<{ media_id: string; transcript: string | null; transcript_status: TranscriptStatus }>(
    `/smartcomm/media/${mediaId}/transcribe`,
    { method: "POST", body: language ? { language } : {} },
  );

/**
 * Download a document sent in chat (audit K1). Through chat, not the Vault:
 * anyone in the conversation may have its files, Vault or not, and the server
 * checks the conversation. A refusal throws with the server's own sentence, so
 * the caller can show it with `errMsg`.
 */
export const downloadChatFile = (vaultId: string, filename: string) =>
  download(`/tenant/smartcomm/files/${vaultId}`, filename);

export const promoteMedia = (mediaId: string, body: { doc_type?: string; entity_ref?: string } = {}) =>
  tenant<{ media_id: string; vault_id: string; already: boolean }>(
    `/smartcomm/media/${mediaId}/promote`,
    { method: "POST", body },
  );

/* ── ERP references ── */
export const searchErp = (q: string, kinds?: ErpKind[]) =>
  tenant<ErpCard[]>(
    `/smartcomm/erp/search?q=${encodeURIComponent(q)}${kinds && kinds.length ? `&kinds=${kinds.join(",")}` : ""}`,
  );
/** The kinds this person may attach, each with its name. */
export const erpKinds = () => tenant<{ kind: ErpKind; label: { en: string; fr: string } }[]>("/smartcomm/erp/kinds");
export const getErpCard = (kind: ErpKind, id: string) =>
  tenant<ErpCard>(`/smartcomm/erp/${kind}/${id}`);

/**
 * One link's preview, fetched NOW, for the composer.
 *
 * The exception to every other preview path in this file: this one waits on the
 * third party, because a person is standing there looking at it with the URL
 * still in their input box. Post-send, the card is always read from the cache and
 * never waited on.
 */
export const previewLink = (url: string) =>
  tenant<{
    url: string;
    state: LinkPreviewState;
    title?: string | null;
    description?: string | null;
    card?: LinkPreview;
    reason?: string | null;
  }>("/smartcomm/links/preview", { method: "POST", body: { url } });

/**
 * A preview image, as an object URL.
 *
 * `linkHash` is the sha256 of the CANONICAL link, which is also the card's own
 * key in the thread response — so the client never handles the remote image URL
 * at all, and cannot be talked into fetching one the cache does not have.
 */
export const linkImageObjectUrl = (linkHash: string, part: "image" | "icon" = "image", signal?: AbortSignal) =>
  tenantObjectUrl(
    `/smartcomm/links/image?link=${encodeURIComponent(linkHash)}${part === "icon" ? "&part=icon" : ""}`,
    signal,
  );

/* ── Per-channel draft ────────────────────────────────────────────────────
 *
 * `comms_draft` has existed since migration 0430 and nothing ever wrote to it,
 * so a half-typed message died with the tab. The composer writes it debounced
 * and clears it BEFORE posting — an autosave landing after a send would restore
 * the text the person just sent.
 *
 * `…ChannelDraft`, not `getDraft`: "draft" already means an unsent EMAIL in
 * this client (`mail-api.getDraft`), and two functions with one name across two
 * modules is ambiguous to a reader before it is ambiguous to anything else. It
 * is also load-bearing — `tests/security/mail-client-api-wiring.test.js` proves
 * every mail wrapper is reached from a screen by matching the call BY NAME, so
 * a chat function called `getDraft` would quietly satisfy that gate on mail's
 * behalf and let a genuinely unwired mail endpoint off its ratchet.
 */
export const getChannelDraft = (id: string) =>
  tenant<{ group_id: string; user_id: string; body: string | null } | null>(
    `/smartcomm/channels/${id}/draft`,
  );
export const saveChannelDraft = (id: string, body: string) =>
  tenant<{ body: string }>(`/smartcomm/channels/${id}/draft`, { method: "PUT", body: { body } });
export const clearChannelDraft = (id: string) =>
  tenant<{ ok: boolean }>(`/smartcomm/channels/${id}/draft`, { method: "DELETE" });

/** `alerts`: how many of the reader's alerts about the conversation left the bell with it. */
export const markRead = (id: string) =>
  tenant<{ ok: boolean; alerts?: number }>(`/smartcomm/channels/${id}/read`, { method: "POST" });
/**
 * Colleagues, searched and paged on the server (audit K2): `q` matches a name
 * or an email across everyone, `offset` is the next page. The reader is never
 * in their own list.
 */
/**
 * The person card a tapped avatar opens (smartcomm.people.js). WORK information
 * only: the same card for every reader, and never the leave type.
 */
export type PersonCard = {
  user_id: string | null;
  employee_id: string | null;
  full_name: string;
  avatar_ref: string | null;
  job_title: string | null;
  department: string | null;
  branch: string | null;
  place_of_work: string | null;
  manager: { employee_id: string; user_id: string | null; full_name: string } | null;
  email: string | null;
  phone_mobile: string | null;
  phone_desk: string | null;
  /** ISO `YYYY-MM-DD`. */
  hired_on: string | null;
  /** IANA zone of the company they work for; null without an HR record. */
  time_zone: string | null;
  working_hours: { start: string; end: string } | null;
  /** Approved leave or mission running today (`current`) or within a fortnight. */
  away: { kind: "leave" | "mission"; starts_on: string; ends_on: string; current: boolean } | null;
  has_account: boolean;
  presence_hidden: boolean;
  last_seen_at: string | null;
  /** What the reader shares with them in chat; null for the reader's own card. */
  shared: {
    groups: { group_id: string; name: string }[];
    group_count: number;
    direct_group_id: string | null;
    photos: { media_id: string; message_id?: string | null; width: number | null; height: number | null }[];
    photo_count: number;
    file_count: number;
  } | null;
};

export const fetchPersonCard = (userId: string) =>
  tenant<PersonCard>(`/smartcomm/people/${encodeURIComponent(userId)}`);

/* ── The conversation menu (audit K4) and Group Info (16 Dec 2026) ───────────
 * Pin is the reader's own; there is no Mute. Leave is anyone's, in a group.
 * The photo, name, description and who is in it are for the group's owner and
 * its admins, which the server checks; `Channel.can_manage` says so in advance.
 * Making admins is the owner's alone (`Channel.can_manage_admins`). */
export const pinChannel = (id: string, pinned: boolean) =>
  tenant(`/smartcomm/channels/${id}/pin`, { method: "POST", body: { pinned } });
export const leaveChannel = (id: string) =>
  tenant<{ left: boolean }>(`/smartcomm/channels/${id}/leave`, { method: "POST" });
export const renameChannel = (id: string, name: string) =>
  tenant<Channel>(`/smartcomm/channels/${id}`, { method: "PATCH", body: { name } });
export const listMembers = (id: string) =>
  tenant<ChannelMember[]>(`/smartcomm/channels/${id}/members`);
export const addMember = (id: string, userId: string) =>
  tenant(`/smartcomm/channels/${id}/members`, { method: "POST", body: { user_id: userId } });
export const removeMember = (id: string, userId: string) =>
  tenant<{ removed: boolean }>(`/smartcomm/channels/${id}/members/${userId}`, { method: "DELETE" });
export const setMemberRole = (id: string, userId: string, role: "ADMIN" | "MEMBER") =>
  tenant(`/smartcomm/channels/${id}/members/${userId}/role`, { method: "PUT", body: { member_role: role } });
export const updateGroupInfo = (id: string, fields: { name?: string; description?: string | null }) =>
  tenant<Channel>(`/smartcomm/channels/${id}`, { method: "PATCH", body: fields });
export const setGroupPhoto = (id: string, file: File, onProgress?: (percent: number) => void, signal?: AbortSignal) =>
  uploadFile<{ group_id: string; avatar_ref: string }>(`/tenant/smartcomm/channels/${id}/photo`, file, {
    field: "file",
    onProgress,
    signal,
  });
export const removeGroupPhoto = (id: string) =>
  tenant<{ group_id: string; avatar_ref: null }>(`/smartcomm/channels/${id}/photo`, { method: "DELETE" });

/** One photo or file of a conversation, with the message it came in. */
export type SharedItem = {
  message_id: string;
  created_at: string;
  sender_user_id?: string | null;
  sender_name?: string | null;
  media_id?: string | null;
  vault_id?: string | null;
  media_kind?: MediaKind | null;
  width?: number | null;
  height?: number | null;
  filename?: string | null;
  content_type?: string | null;
  size_bytes?: number | null;
};
export type SharedPage = {
  group_id: string;
  kind: "PHOTOS" | "FILES";
  items: SharedItem[];
  has_more: boolean;
  /** On the first page only. */
  counts: { photos: number; files: number } | null;
};
export const listShared = (id: string, kind: "PHOTOS" | "FILES", opts: { beforeId?: string | null; limit?: number } = {}) => {
  const p = new URLSearchParams({ kind });
  if (opts.beforeId) p.set("before_id", opts.beforeId);
  if (opts.limit) p.set("limit", String(opts.limit));
  return tenant<SharedPage>(`/smartcomm/channels/${id}/shared?${p.toString()}`);
};

/* Personal, tenant-scoped snippets. */
export type QuickPhrase = { quick_reply_id: string; label: string; body: string };
export const listQuickPhrases = () => tenant<QuickPhrase[]>("/smartcomm/quick-replies");
export const saveQuickPhrase = (data: { label: string; body: string }, id?: string) =>
  tenant<QuickPhrase>(`/smartcomm/quick-replies${id ? `/${id}` : ""}`, { method: id ? "PATCH" : "POST", body: data });
export const deleteQuickPhrase = (id: string) => tenant(`/smartcomm/quick-replies/${id}`, { method: "DELETE" });

/* ── 1:1 voice calls (Smart Comms PR-1) ──────────────────────────────────────
 * The server owns the call row (RINGING → IN_CALL → terminal) and both timers;
 * these calls only create, move, and read it. Media is P2P and never touches
 * the API — `ice` below is the ONLY server→client network input the engine
 * gets (STUN/TURN, time-limited TURN credential).
 */
export type CallStatus =
  | "RINGING" | "IN_CALL"
  | "ENDED" | "NO_ANSWER" | "CANCELLED" | "DECLINED" | "BUSY" | "FAILED";
export type CallEndReason =
  | "hangup" | "declined" | "cancelled" | "no_answer" | "busy" | "max_duration" | "ice_failed"
  | "disconnected" | "hold_timeout" | "became_group";

export type IceServer = {
  urls: string | string[];
  username?: string;
  credential?: string;
};
/** `iceTransportPolicy` "relay" is the tenant's relay-only privacy setting
 *  (audit C13): no host or reflexive candidates, so neither side learns the
 *  other's IP address. Absent from an older server, which means "all". */
export type IceConfig = {
  iceServers: IceServer[];
  turnConfigured: boolean;
  iceTransportPolicy?: "all" | "relay";
  expiresAt?: string | null;
};

/** Who is away from a call that is on hold, and since when; both null when it is
 *  not. `at` is the server's time when it said so. */
export type CallHoldState = {
  caller_away_since?: string | null;
  callee_away_since?: string | null;
  at?: number;
};

export type Call = CallHoldState & {
  call_id: string;
  /** A group is another shape: GroupCallView. */
  kind?: "DIRECT";
  /** The person called is on another call: this one waits (not a ring yet). */
  waiting?: boolean;
  group_id: string;
  caller_id: string;
  callee_id: string;
  status: CallStatus;
  started_at: string;
  connected_at?: string | null;
  ended_at?: string | null;
  duration_seconds?: number | null;
  end_reason?: CallEndReason | null;
  channel_name?: string | null;
  caller_name?: string | null;
  callee_name?: string | null;
  /** The tenant's recording kill switch, as the call row reports it (PR-2).
   *  False means: no recorder arms, no consent banner shows, because nothing is
   *  being recorded. Absent on the ring payload an older server sends. */
  recording_enabled?: boolean;
  /** May this person choose: are they the caller, of a company that records
   *  (G0)? With the dial, and with every read that takes a call up again. */
  recording_available?: boolean;
  /** When the caller turned the recording on during the call; empty when it was
   *  on from the answer (G0). */
  recording_on_at?: string | null;
  /** The tenant's RNNoise default (PR-3, §4.4). False means this tenant has
   *  switched the yard filter off for everyone; the per-user preference can
   *  still override it either way. Absent on a ring payload from an older
   *  server, which is why the client treats "absent" as "on". */
  noise_suppression?: boolean;
  /** Who shares a screen in it (group-call-api.ts `showOnCall`); `people_rev` goes up
   *  with every change. `screen_lost`: this person did, on the page before this one. */
  presenter_id?: string | null;
  people_rev?: number;
  screen_lost?: boolean;
  /** Where the record pipeline is for this call (the row's own column). */
  transcription_state?: CallTranscriptState | null;
  /** The summary's status, when the call has one (list and detail reads). */
  draft_status?: CallSummaryDraft["draft_status"] | null;
};

/** What this person's app may offer (PR-6, audit F10). */
export type CallCapabilities = {
  calls: boolean;
  can_dial: boolean;
  recording: boolean;
  settings_admin: boolean;
  /** May run Settings → Calls → Test Calls (MOD-64 Test right, PR-7). */
  can_test?: boolean;
  /** The design of the call screen: one for the whole company. */
  call_screen?: CallScreen;
  /** Group calls: null when the company has none, and nothing is said of them.
   *  Not available while the call server is away. */
  group?: { available: boolean; max_people: number } | null;
};
/** Route: both people and the line between them. Portrait: the other person, large. */
export type CallScreen = "route" | "portrait";
export const fetchCallCapabilities = () => tenant<CallCapabilities>(`/smartcomm/calls/capabilities`);

/** One outside company that receives call data (PR-6, audit G2). */
export type CallProcessor = { vendor: string; role: string; name: string; country: string };
export type CallProcessing = {
  recording_enabled: boolean;
  /** The companies are named to a settings admin only; for anyone else the
   *  three lists are empty and `outside_services` says whether there are any. */
  named: boolean;
  outside_services: boolean;
  transcription: CallProcessor[];
  summary: CallProcessor[];
  network: CallProcessor[];
  /** Whether a relay of the company's own (TURN) is configured at all. */
  relay_configured: boolean;
};
export const fetchCallProcessing = () => tenant<CallProcessing>(`/smartcomm/calls/processing`);
/** Choose the call screen's design for everyone in the company (MOD-70 edit). */
export const saveCallScreen = (design: CallScreen) =>
  tenant<{ design: CallScreen }>(`/smartcomm/calls/screen`, { method: "PUT", body: { design } });

/**
 * The company's stored call settings, read under Calls (MOD-64V view) rather
 * than Settings, so a role without MOD-70 sees its company's real values
 * (CA-01). Each is the setting's stored value, or null when never set.
 */
export type CallCompanySettings = {
  call_recording: Record<string, unknown> | null;
  call_noise_suppression: Record<string, unknown> | null;
  call_privacy: Record<string, unknown> | null;
};
export const fetchCallCompanySettings = () =>
  tenant<CallCompanySettings>(`/smartcomm/calls/company-settings`);

/** A settings admin erases one person's call records (PR-6, audit G3). */
export type CallErasure = { user_id: string; calls: number; audio_parts: number; audio_failed: number; transcripts: number; drafts: number };
export const eraseUserCallRecords = (userId: string) =>
  tenant<CallErasure>(`/smartcomm/calls/erase-user`, { method: "POST", body: { user_id: userId } });

/**
 * How new this page is (smartcomm.call.vocab APP_LEVELS on the server), said at
 * the dial, at the answer, on a return, with every beat and with every read of
 * calls. The server does not turn the recording on towards a page that would not
 * hear of it (1), and gives a group call only to one that knows what it is, and
 * records its own person's voice there (3). 4 draws a screen somebody shares in a
 * group, 5 in a call of two as well: whoever shares reads who cannot see it.
 */
export const CALL_APP = 5;

/** Dial on a DIRECT channel. The partner is resolved server-side; `ice` is
 *  the dialer's config for the engine to start collecting candidates. */
/** What dial and accept answer with: the row, this side's ICE config, and the
 *  key to this one call (below). */
export type StartedCall = Call & {
  ice: IceConfig;
  call_key?: string | null;
  /** Hold and Answer: the call that went on hold for this one. */
  on_hold?: CallHoldState & { call_id: string };
};
export const dialCall = (groupId: string) =>
  tenant<StartedCall>(`/smartcomm/calls`, { method: "POST", body: { group_id: groupId, app: CALL_APP } });
/** Accept carries the acceptor's own ICE config — the callee's engine starts
 *  at answer time and needs TURN creds in the same response. */
export const acceptCall = (id: string, opts: { hold?: boolean } = {}) =>
  tenant<StartedCall>(`/smartcomm/calls/${id}/accept`, {
    // `hold`: the call I am on goes on hold for this one.
    method: "POST", body: { app: CALL_APP, ...(opts.hold ? { hold: true } : {}) },
  });
/** What the server says about this call's recording. */
export type CallRecordingState = { recording_enabled?: boolean; recording_on_at?: string | null };
/** The caller's choice (G0): both ways while it rings, only on during the call. */
export const setCallRecording = (id: string, on: boolean) =>
  tenant<CallRecordingState & { call_id: string }>(`/smartcomm/calls/${id}/record`, { method: "POST", body: { on } });
export const declineCall = (id: string) =>
  tenant<Call>(`/smartcomm/calls/${id}/decline`, { method: "POST" });

/**
 * The call's own routes (owner, 29/12/2026). Locking Praxis ends the session
 * and wipes the page's tokens while two people go on talking, so dial and
 * accept hand each side a signed key for that one call. With it a locked page
 * can still end the call, say it is alive and send its recording. A device that
 * has the key uses it signed in as well: one way, always the one that works.
 */
export const HELD = "/smartcomm/held-call";
export const byKey = (key: string) => ({ auth: false, headers: { Authorization: `Bearer ${key}` } });

/** How the call stands now: the row, or from the key only its state. */
export type CallState = Pick<Call, "call_id" | "status"> & Partial<Call>;
export const getCallState = (id: string, key?: string | null): Promise<CallState> =>
  key ? tenant<CallState>(HELD, byKey(key)) : (getCall(id) as Promise<Call>);

/** The call I am on or that is ringing, from either end, on whichever device. */
export type CurrentCall = Call & {
  side: CallRecordSide;
  since: string;
  /** While it rings. */
  ring_seconds_left?: number;
  /** The other call I am on, which is on hold. */
  held_call?: (Call & { side: CallRecordSide }) | null;
  /** Somebody who waits for me while I am on this one. */
  waiting_call?: (Call & { ring_seconds_left?: number }) | null;
  /** The group this call is becoming (guide §3.7). */
  group_call?: GroupCallView | null;
};
export const getCurrentCall = () => tenant<CurrentCall | GroupCallView | null>(`/smartcomm/calls/current?app=${CALL_APP}`);

/**
 * "My audio is still up" (field notes FN-2 and FN-5). It is the only thing the
 * server judges a call by, so it goes over HTTP and not over the live
 * connection, which may be the very thing that is down (a corridor 4G handover,
 * a tab in the background, a server that went away). The answer says how the
 * call stands: one that is over there is ended here, and a recording that was
 * turned on while this page could not be told is told here.
 */
export const reportCallAlive = (id: string, key?: string | null) =>
  tenant<CallHoldState & CallRecordingState & Pick<Call, "presenter_id" | "people_rev"> & { recorded: boolean; status: CallStatus }>(key ? `${HELD}/alive` : `/smartcomm/calls/${id}/alive`, {
    method: "POST", body: { app: CALL_APP }, ...(key ? byKey(key) : {}),
  });

/**
 * Taking a call up on this page: it was refreshed, or the call moves here from
 * another device (owner, 29/12/2026). The answer holds what dial and accept gave
 * the first page. `device` is this page; every other one of mine lets go.
 */
export type RejoinedCall = StartedCall & {
  side: CallRecordSide;
  /** How long ago it was answered, by the server's clock. */
  elapsed_ms: number;
  /** The highest part of my recording there, and the first number free for a
   *  device that does not know its own. */
  last_part: number;
  next_part: number;
};
const onCall = (id: string, what: string, key?: string | null) => (key ? `${HELD}/${what}` : `/smartcomm/calls/${id}/${what}`);
export const rejoinCall = (id: string, device: string, key?: string | null) =>
  tenant<RejoinedCall>(onCall(id, "rejoin", key), { method: "POST", ...(key ? byKey(key) : {}), body: { device, app: CALL_APP } });

/** My device lost its microphone, or (`them`) theirs did and their page is
 *  frozen. `keepalive`: this page may be frozen a moment later. */
export const holdCall = (id: string, of: "me" | "them", key?: string | null) =>
  tenant<CallHoldState>(onCall(id, "hold", key), { method: "POST", keepalive: true, ...(key ? byKey(key) : {}), body: { of } });
export const resumeCall = (id: string, key?: string | null) =>
  tenant<CallHoldState>(onCall(id, "resume", key), { method: "POST", ...(key ? byKey(key) : {}) });
/** A phone's page left the screen, or is back; `mic`: its microphone still works. */
export const reportCallView = (id: string, view: { out: boolean; mic?: boolean }, key?: string | null) =>
  tenant<CallHoldState>(onCall(id, "view", key), { method: "POST", keepalive: true, ...(key ? byKey(key) : {}), body: view });
/** Go to the call that is on hold; the one I am on goes on hold instead. */
export const switchCall = (id: string) =>
  tenant<CallHoldState & { on_hold?: CallHoldState & { call_id: string } }>(`/smartcomm/calls/${id}/switch`, { method: "POST" });
export const hangupCall = (id: string, key?: string | null) =>
  tenant<Call>(onCall(id, "hangup", key), { method: "POST", ...(key ? byKey(key) : {}) });
/**
 * The call failed on this device: ICE exhausted, or the engine could not start.
 * `reason` is what actually broke ("ice_failed", "NotReadableError: ..."), which
 * the server logs against the call (audit 08/12/2026: it used to get no body).
 * `stage` says whether there ever was sound: the engine did not `start`, an
 * answered call never got sound (`connect`), or it had sound and lost it
 * (`media`). The first two are a failed call, the last one a lost one.
 */
export type CallFailure = { reason: string; stage?: "start" | "connect" | "media"; detail?: string };
export const reportCallFailure = (id: string, failure: CallFailure = { reason: "ice_failed" }, key?: string | null) =>
  tenant<Call>(key ? `${HELD}/fail` : `/smartcomm/calls/${id}/fail`, {
    method: "POST",
    ...(key ? byKey(key) : {}),
    body: {
      reason: failure.reason.slice(0, 120),
      stage: failure.stage,
      detail: failure.detail?.slice(0, 300),
    },
  });
/** One row of the Calls list: the call, plus what its badges need. */
export type CallListRow = Call & {
  channel_name?: string | null;
  notified_at?: string | null;
  summary_update_available?: boolean | null;
};
export const listCalls = () => tenant<(CallListRow | GroupCallView)[]>(`/smartcomm/calls?app=${CALL_APP}`);
export const getCall = (id: string) => tenant<Call | GroupCallView>(`/smartcomm/calls/${id}?app=${CALL_APP}`);

/* ── The call record half (Smart Comms PR-2) ─────────────────────────────────
 * Recorded audio goes up in PARTS as they are cut (every 120 s, each a
 * complete file), each side then says how many it made, and everything after
 * that is a read: the transcript, the caller's draft, and the caller's send.
 * `recording_enabled` on the call row is the tenant's kill switch — when it is
 * false there is no recorder, no consent banner, and these routes 403.
 */
export type CallRecordSide = "caller" | "callee";
/** Whose voice it is, in any call: one of those two, or a person's seat in a group. */
export type CallSpeaker = CallRecordSide | `p${number}`;
/** One of the two of a call of two, and not a seat in a group. */
export const isOneOfTwo = (side: CallSpeaker): side is CallRecordSide => side === "caller" || side === "callee";
/** NO_RECORDING: nothing was recorded (recording off, no audio uploaded, or
 *  the call never connected). Terminal; shown as "Not recorded". */
export type CallTranscriptState =
  | "PENDING" | "PROCESSING" | "CERTIFIED" | "TRANSCRIPTION_FAILED" | "NO_RECORDING";
/** Where a transcript's words came from. groq and gemini both transcribe the
 *  stored audio; browser-live is the retired in-call capture (old calls only). */
export type CallTranscriptProvider = "groq" | "gemini" | "browser-live";
export type CallProvenance = CallTranscriptProvider | "transcript-only";

/** In a group, null is nobody in particular. */
export type CallSummaryKeyPoint = { text: string; raised_by: CallSpeaker | null };
export type CallSummaryFollowUp = { text: string; owner: CallSpeaker | null; due: string | null };
/** Somebody who was on a group call, and the side their words stand under. */
export type CallVoice = { side: CallSpeaker; user_id: string; name: string | null };
/** What became of one person's words in a group (`heardOf` on the server). */
export type CallVoiceHeard = CallVoice & {
  status: "SPOKE" | "SAID_NOTHING" | "NOT_RECORDED" | "NOT_TRANSCRIBED" | "PENDING" | "NOTHING_TO_RECORD" | "ERASED" | "DELETED";
};
/** KEPT: of a call that grew from one of two. It stays on the call's record. */
export type CallSummaryStatus = "PENDING_REVIEW" | "SENT" | "DISCARDED" | "KEPT";

export type CallSummaryDraft = {
  summary_id: string;
  summary_text: string;
  key_points: CallSummaryKeyPoint[];
  follow_ups: CallSummaryFollowUp[];
  language: "en" | "fr";
  provenance: CallProvenance;
  draft_status: CallSummaryStatus;
  sent_message_id: string | null;
  update_available: boolean;
  update_message_id: string | null;
  regenerate_count: number;
};

/** A stretch of one side's recording with no transcript: a part that failed
 *  on both providers, is still pending, or never arrived. Seconds from the
 *  start of that side's recording. */
export type CallTranscriptGap = { side: CallSpeaker; from_s: number; to_s: number; parts: number[] };

/** A caller's draft waiting in a conversation (the pinned card). */
export type PendingCallSummary = {
  call_id: string;
  drafted_at: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  provenance: CallProvenance;
  transcription_state: CallTranscriptState | null;
  /** When the caller pressed Later: the card goes, the draft stays in Calls (PPL-12). */
  put_away_at?: string | null;
};

export type CallTranscriptReason = "SIDE_NOT_RECORDED" | "PARTS_NOT_TRANSCRIBED" | "OVER_BUDGET" | "TRANSCRIPTION_FAILED";

export type CallSummaryView = {
  call_id: string;
  group_id: string;
  gaps: CallTranscriptGap[];
  transcription_state: CallTranscriptState;
  /** Why the transcript is incomplete, as a code (audit C11); never the
   *  provider's own message. */
  transcription_reason: CallTranscriptReason | null;
  recording_enabled: boolean;
  is_caller: boolean;
  /** A group's people. */
  people?: CallVoice[];
  summary: CallSummaryDraft | null;
};

export type CallTranscriptSide = {
  side: CallSpeaker;
  label: string;
  name: string | null;
  provider: CallTranscriptProvider | null;
  certified: boolean;
  text: string | null;
  parts: {
    part_index: number;
    text: string;
    language: "en" | "fr";
    provider: CallTranscriptProvider;
    certified: boolean;
  }[];
};

/** One turn of a call read as a conversation (the server's `buildTurns`). */
export type CallTranscriptTurn = {
  side: CallSpeaker;
  name: string | null;
  /** Seconds from the start of the call's recording to when the turn began. */
  at_s: number;
  text?: string;
  language?: "en" | "fr";
  /** false: this part had no sentence times; the turn sits where its part began. */
  exact?: boolean;
  /** A stretch with no transcript, ending at `to_s`. */
  gap?: boolean;
  to_s?: number;
};

export type CallTranscriptView = {
  call_id: string;
  state: CallTranscriptState;
  reason: CallTranscriptReason | null;
  certified: boolean;
  provenance: CallTranscriptProvider;
  text: string;
  sides: CallTranscriptSide[];
  /** True when the times of the sentences were kept, so `turns` is the call in
   *  order. False (or absent, from an older server): read `sides`. */
  timed?: boolean;
  turns?: CallTranscriptTurn[];
  parts: {
    side: CallSpeaker;
    part_index: number;
    language: "en" | "fr";
    provider: CallTranscriptProvider;
    certified: boolean;
  }[];
  /** Every recorded part and where it stands. */
  recording?: {
    side: CallSpeaker;
    part_index: number;
    status: "PENDING" | "OK" | "FAILED";
    duration_seconds: number;
    provider: CallTranscriptProvider | null;
    purged: boolean;
  }[];
  gaps?: CallTranscriptGap[];
  /** Seconds into the call, when the recording was turned on during it (G0). */
  recording_started_s?: number | null;
  /** Everybody who was on a group, also those who are not in the text. */
  people?: CallVoiceHeard[];
};

/** The card a chat reader sees for a posted call summary. Resolved on every
 *  thread read, so it shows the record as it stands rather than as it stood
 *  when the caller pressed send. */
export type CallCard = {
  call_id: string;
  summary_text: string;
  key_points: CallSummaryKeyPoint[];
  follow_ups: CallSummaryFollowUp[];
  language: "en" | "fr";
  provenance: CallProvenance;
  draft_status: CallSummaryStatus;
  update_available: boolean;
  duration_seconds: number | null;
  /** When the call was placed (CALL-05); older servers send none. */
  started_at?: string | null;
  ended_at: string | null;
  call_status: string;
  transcription_state: CallTranscriptState | null;
  caller_name: string | null;
  callee_name: string | null;
  kind?: "GROUP";
  /** The people who were on a group. */
  people?: CallVoice[];
  /** May this reader open a group's transcript: the server's answer, for them alone.
   *  Somebody the host took out was on it, and may not. */
  may_read?: boolean;
};

// ── Test calls (calls audit PR-7, O5) ─────────────────────────────────────
export type DiagStepKey =
  | "worker" | "schedules" | "signals" | "ring" | "microphone" | "audio"
  | "connection" | "recording" | "transcription" | "summary" | "cleanup" | "group_calls";
export type DiagStatus = "pending" | "running" | "pass" | "warn" | "fail" | "skipped";
export type DiagCheck = { label: string; ok: boolean; ms?: number | null; match?: number | null; error?: string | null; heard?: string };
export type DiagStep = {
  key: DiagStepKey;
  n: number;
  title: string;
  status: DiagStatus;
  ms?: number | null;
  code?: string | null;
  cause?: string | null;
  fix?: string | null;
  detail?: { checks?: DiagCheck[] } & Record<string, unknown>;
};
export type DiagRun = {
  run_id: string;
  user_id: string;
  env: "live" | "sandbox";
  started_at: string;
  finished_at: string | null;
  /** UNFINISHED: the page was closed before the end (PPL-13). */
  status: "RUNNING" | "PASSED" | "WARN" | "FAILED" | "UNFINISHED";
  steps: DiagStep[];
  report: string | null;
};
export type DiagRunRow = Omit<DiagRun, "steps" | "report"> & { user_name: string | null };
export type DiagCap = { limit: number; used: number; remaining: number; next_available_at: string | null };
/** What the device reports for one of its steps. */
export type DiagResult = {
  status: "pass" | "warn" | "fail" | "skipped";
  ms?: number | null;
  code?: string | null;
  cause?: string | null;
  fix?: string | null;
  detail?: Record<string, string | number | boolean | null>;
};

const DIAG = "/smartcomm/diagnostics/runs";
export const listDiagRuns = () => tenant<{ runs: DiagRunRow[]; cap: DiagCap }>(DIAG);
export const startDiagRun = (appVersion?: string) =>
  tenant<DiagRun>(DIAG, { method: "POST", body: appVersion ? { app_version: appVersion } : {} });
export const getDiagRun = (id: string) => tenant<DiagRun>(`${DIAG}/${id}`);
export const ackDiagSignal = (id: string, nonce: string) =>
  tenant<DiagRun>(`${DIAG}/${id}/signal`, { method: "POST", body: { nonce } });
export const diagRing = (id: string, endpoint: string) =>
  tenant<{ nonce: string; result: TestRingResult }>(`${DIAG}/${id}/ring`, { method: "POST", body: { endpoint } });
export const diagIce = (id: string) => tenant<IceConfig & { turnConfigured?: boolean }>(`${DIAG}/${id}/ice`);
/** A room of this run's own on the call server for group calls. */
export const diagRoom = (id: string) =>
  tenant<{ url: string | null; pass: string; relay: RTCIceServer[] }>(`${DIAG}/${id}/room`, { method: "POST" });
export const reportDiagStep = (id: string, key: DiagStepKey, result: DiagResult) =>
  tenant<DiagRun>(`${DIAG}/${id}/steps/${key}`, { method: "PUT", body: result });
export const uploadDiagPart = (id: string, index: number, file: File) =>
  uploadFile<DiagRun>(`/tenant${DIAG}/${id}/parts`, file, { field: "file", fields: { part_index: index } });
export const finishDiagRun = (id: string) => tenant<DiagRun>(`${DIAG}/${id}/finish`, { method: "POST" });

/** One recorded part of this side's audio. */
export const uploadCallPart = (
  callId: string,
  file: File,
  fields: {
    side: CallSpeaker;
    part_index: number;
    part_count: number;
    duration_ms?: number;
    /** When it began, in ms from the answer (in a group, from when the second
     *  person came in): a hold or a return leaves time that nobody recorded, and
     *  adding up lengths forgets it. */
    started_ms?: number;
    language?: "en" | "fr";
  },
  key?: string | null,
) =>
  uploadFile<unknown>(key ? `/tenant${HELD}/recording` : `/tenant/smartcomm/calls/${callId}/recording`, file, {
    field: "file",
    fields: { ...fields },
    ...(key ? byKey(key) : {}),
  });

/** This side has finished recording and made `parts` parts (0 is allowed). In a
 *  group it is said of each time the person came in (`stay`). */
export const completeCallRecording = (callId: string, body: { side: CallSpeaker; parts: number; stay?: number }, key?: string | null) =>
  tenant<{ call_id: string; side: CallSpeaker; parts: number; received: number }>(
    key ? `${HELD}/recording/complete` : `/smartcomm/calls/${callId}/recording/complete`,
    { method: "POST", body, ...(key ? byKey(key) : {}) },
  );
/** An admin runs a failed part through Groq, then Gemini, once more. */
export const rerunCallPart = (callId: string, side: CallSpeaker, part: number) =>
  tenant<{ call_id: string; side: CallRecordSide; part_index: number; status: string }>(
    `/smartcomm/calls/${callId}/recording/${side}/${part}/rerun`,
    { method: "POST" },
  );

export const getCallTranscript = (callId: string) =>
  tenant<CallTranscriptView>(`/smartcomm/calls/${callId}/transcript`);
export const getCallSummary = (callId: string) =>
  tenant<CallSummaryView>(`/smartcomm/calls/${callId}/summary`);
export const sendCallSummary = (
  callId: string,
  data: { summary_text?: string; key_points?: CallSummaryKeyPoint[]; follow_ups?: CallSummaryFollowUp[] },
) =>
  tenant<{ call_id: string; is_update: boolean; message_id: string }>(
    `/smartcomm/calls/${callId}/summary/send`,
    { method: "POST", body: data },
  );
export const discardCallSummary = (callId: string) =>
  tenant<{ call_id: string; draft_status: string }>(
    `/smartcomm/calls/${callId}/summary/discard`,
    { method: "POST" },
  );
/** Later (PPL-12): take the card out of the conversation; the draft stays in Calls. */
export const putCallSummaryAway = (callId: string) =>
  tenant<{ call_id: string; put_away_at: string }>(`/smartcomm/calls/${callId}/summary/later`, { method: "POST" });
/** The EN/FR toggle (§4.10). Queued (audit C8): the answer is 202, and the
 *  rewritten draft is read once `call:summary_ready` (redraft) arrives. */
export const regenerateCallSummary = (callId: string, language: "en" | "fr") =>
  tenant<{ call_id: string; language: "en" | "fr"; queued: true }>(
    `/smartcomm/calls/${callId}/summary/regenerate`,
    { method: "POST", body: { language } },
  );
/** Refreshed TURN credential for a live call, fetched before an ICE restart
 *  when the one minted at dial is close to expiry. */
export const getCallTurn = (id: string) => tenant<IceConfig>(`/smartcomm/calls/${id}/turn`);

/** One call ringing for me, from the ringing read (audit A13). */
export type RingingCall = Call & {
  caller_name: string | null;
  /** Seconds left in the ring window, by the server's clock. */
  ring_seconds_left: number;
  recording_enabled: boolean;
  noise_suppression: boolean;
};
/** A group that rings for me (lib/group-call-api.ts). */
export type RingingGroup = GroupRing & { kind: "GROUP"; status: CallStatus; ring_seconds_left: number };
/** Calls ringing for me now: read on connect, reconnect and return to the
 *  foreground, so an app opened mid-ring shows the ring. */
export const getRingingCalls = () => tenant<(RingingCall | RingingGroup)[]>(`/smartcomm/calls/ringing?app=${CALL_APP}`);

/** What a test ring did (the push service's answer for this device). */
export type TestRingResult = { sent: number; failed: number; total: number; pruned?: number; reason?: string };
/** A real ring push to THIS device only (Settings → Calls, audit A15). */
export const sendTestRing = (endpoint: string) =>
  tenant<TestRingResult>(`/smartcomm/calls/test-ring`, { method: "POST", body: { endpoint } });

export type ScheduledMessage = {
  schedule_id: string; group_id: string; body: string; attachments: PostedAttachment[];
  send_at: string; timezone: string; status: "PENDING" | "SENT" | "CANCELLED" | "FAILED";
  last_error?: string | null; message_id?: string | null;
};
export const listScheduledMessages = (channelId: string) => tenant<ScheduledMessage[]>(`/smartcomm/channels/${channelId}/scheduled`);
export const scheduleMessage = (channelId: string, data: { body: string; attachments: PostedAttachment[]; reply_to?: string | null; send_at: string; timezone: string; request_id: string }) =>
  tenant<ScheduledMessage>(`/smartcomm/channels/${channelId}/scheduled`, { method: "POST", body: data });
export const rescheduleMessage = (id: string, send_at: string, timezone: string) => tenant<ScheduledMessage>(`/smartcomm/scheduled/${id}`, { method: "PATCH", body: { send_at, timezone } });
export const cancelScheduledMessage = (id: string) => tenant(`/smartcomm/scheduled/${id}`, { method: "DELETE" });
