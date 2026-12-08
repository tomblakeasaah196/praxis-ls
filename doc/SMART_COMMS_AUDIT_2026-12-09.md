# Smart Comms · Help Center audit (09/12/2026)

The audit step of the Smart Comms area chat (`doc/HELP_CENTER.md` §13). Read from the code at
`76abb0f3` (main after #806), tab by tab, as each role would meet the screens on a computer and a
phone. Every finding has a file and a line; the PR that writes the chapter fixes them, as JBS Praxis's
answers below decide. Paths are under `client/src/` unless they start with `src/`.

Area: **Smart Comms** (`/comms`), five tabs, one permission each (owner, 08/12/2026): **Chat**
(MOD-64T), **Mail** (MOD-72), **Client Inbox** (MOD-64C), **Calls** (MOD-64V, only while calls are on)
and **Email Setup** (MOD-64S). Chat, Calls and Mail are the live ones in LIVE and TEST alike; the Client
Inbox and Email Setup follow the mode.

## Chat (`/comms`)

| # | Where | What a person meets | Fix |
|---|---|---|---|
| K1 | `features/comms/chat/attachments.tsx:149`, `src/modules/vault/document_vault/document_vault.routes.js:71` | A PDF or Office file sent in chat is stored in the Vault, and its download needs the Vault (MOD-64). Someone with Chat and no Vault gets "Couldn't download that file." | Answer Q2 |
| K2 | `lib/smartcomm-api.ts:550`, `src/modules/smartcomm/smartcomm.repo.js:634` | Colleagues load 50 at a time, by name. Past the 50th, a person cannot be picked in **New Conversation**, and their messages read "Someone" | Search colleagues on the server; take sender names from the conversation |
| K3 | `features/comms/team-chat.tsx:244` | You are in your own **People** list: a chat with yourself, or a "group" of two | Leave yourself out |
| K4 | `team-chat.tsx:426`, `src/modules/smartcomm/smartcomm.routes.js:84` | Nothing can be changed on a conversation once made: no rename, add or remove people, leave, pin, mute. The pin and mute marks on a row can never appear | Answer Q3 |
| K5 | `chat/attachments.tsx:254`, `chat/message-bubble.tsx:432` | **Save to vault** is offered to roles the server refuses (it needs Chat edit) | Ask for the grant |
| K6 | `chat/message-text.tsx:95` | A link to a screen typed in a message is a link for a reader who cannot open it | `AccessLink whenDenied="text"` |
| K7 | `team-chat.tsx:831` | **Forward to** lists only the conversations loaded so far | Search on the server |
| K8 | `chat/forward-dialog.tsx:179` | The forward list prints "direct" or "department" | Direct / Group |
| K9 | `chat/forward-dialog.tsx:190`, `chat/erp-picker.tsx:195` | Helper sentences printed in dialogs | Behind the ⓘ |
| K10 | `chat/erp-picker.tsx:172`, `chat/erp-card.tsx:108` | A record's status reads "partially paid", lowercase, untranslated | The shared status names |
| K11 | `chat/voice-recorder.tsx:235` | "Stop and attach the recording" sends it at once | "Stop and send" |
| K12 | `team-chat.tsx:243` | **People** is an empty box while loading, on a failure, or when nobody matches | Loading, error and "No one matches." |
| K13 | `team-chat.tsx:284`, `chat/composer-actions.tsx:58`, `chat/message-bubble.tsx:200,371`, `chat/voice-note.tsx:680` | Sentence-case buttons beside Title Case ones (**Start chat**, **Back to tools**, **Remove star**, **Show transcript**, **Delete message**), and a tooltip cased unlike its button's name | Title Case |
| K14 | `team-chat.tsx:143,163,216,269,330,1188,1330,1509`, `chat/forward-dialog.tsx:115`, `features/comms/hub.tsx:163` | Words with no French ("No messages yet", "Someone", "5m"), and sentences glued from pieces | `tr()` / `tv()` |
| K15 | `chat/message-bubble.tsx:62`, `chat/timeline.ts:149` | A message's time follows the computer's setting: "02:02 PM" beside "14:02" | 24-hour, `en-GB` |
| K16 | `team-chat.tsx:1494` | A read-only role has no box to type in, nothing says why, and an empty chat says "say hello" | A one-line note |
| K17 | `chat/message-bubble.tsx:199` | Deleting a message mentions "Certified exports of this channel", which no screen has | Plain words |
| K18 | `src/modules/smartcomm/smartcomm.service.js:45,212,242,579`, `smartcomm.validator.js:246` | Server words a person reads: "You are not a member of this channel", "Invalid body", "a message needs a body or media"; a failed send says only "Not sent" | Plain words, and the reason under **Not sent** |
| K19 | `chat/attachments.tsx`, `chat/message-bubble.tsx` | The Vault is "vault", "the vault", "the document vault" in one action | One name |
| K20 | `call/thread-call-strip.tsx:71`, `chat/message-bubble.tsx:419`, `team-chat.tsx:709`, `chat/erp-picker.tsx:47` | An em dash read aloud, "(attachment)" against "Attachment", an unlabelled search box, record kinds offered that the reader cannot open | Small fixes |

## Mail (`/comms/mail`)

| # | Where | What a person meets | Fix |
|---|---|---|---|
| M1 | `src/modules/mail/mail/thread.repo.js:1189`, `features/comms/inbox/index.tsx:368` | **Empty the bin** and **Empty spam** empty every mailbox you can open, shared ones too, though the screen shows one | Only the mailbox on screen, named in the question |
| M2 | `src/modules/mail/mail/search.js:87` | `after:03/07/2026` searches from 7 March; `before:13/07/2026` finds nothing | Day-first and ISO dates |
| M3 | `inbox/index.tsx:279`, `src/modules/mail/mail/mail.routes.js:315` | A read-only reader gets "No permission for MOD-72.edit" on every unread email they open | Marking read is your own: allowed at view |
| M4 | `inbox/thread-view.tsx:1074`, `inbox/composer/index.tsx:927`, `inbox/work/assist.tsx:427` | **Summarise**, **Write With AI** and **Dictate** show when Mail AI is off and answer "Feature 'mail.ai' is off for this tenant". After a failure **Summarise** stays grey | Answer Q7; reset after a failure |
| M5 | `inbox/work/convert.tsx:15,151` | **Turn into a record** prints "Created in MOD-20…", offers records you cannot create, and calls a Purchase Request a "Purchase Requisition" | The module's name, only what you can create, one name |
| M6 | `inbox/work/binding.tsx:163,211` | **Link to a file or client** can find files only; a client needs a typed `client:` reference. An em dash; buttons **No** and **Not this one** | A client search, **Unlink**, a colon |
| M7 | `inbox/index.tsx:646`, `inbox/thread-view.tsx:905` | Labels: nothing makes one, none can be taken off, yet **Filter** and **Label as** offer them | Answer Q6 |
| M8 | `src/modules/mail/mail/thread.service.js:217,417,447`, `inbox/index.tsx:320` | "5 deleted." counts messages in one place and conversations in another; kept (sealed) messages are promised and not reported | Say which, and what was kept |
| M9 | `lib/i18n-dict.ts` | About 30 Mail words show in English in French, some because their key still has the old dash | Keys moved, French added |
| M10 | `src/modules/mail/mail/outbox.service.js:482,541`, `migrations/tenant/10734*` | Em dashes in messages the server sends ("Too late — that message has already left."), and notice reasons in mail jargon ("RFC 3834") | Plain words, no dash |
| M11 | `inbox/thread-list.tsx:599`, `src/modules/mail/mail/thread.service.js:215`, `src/modules/mail/mail/convert.service.js:90,178` | Developer words reach the screen: "conversation not found; conversation not found", "entity_ref is required, as kind:id" | Plain words |
| M12 | `inbox/thread-view.tsx:1240`, `inbox/thread-list.tsx:526`, `inbox/composer/new-message.tsx:75` | A read-only reader is offered a composer from a `mailto:` link, ticks with nothing to do, and **Retry Sync** | Ask for the grant |
| M13 | `inbox/thread-list.tsx:368,585`, `inbox/index.tsx:370` | The folder is **Trash**, its button **Empty the bin**; bulk **Spam** and **Trash** are nouns; no bulk **Move to Inbox** | One word, verbs, the missing button |
| M14 | `inbox/work/binding.tsx`, `inbox/work/convert.tsx`, `inbox/thread-view.tsx`, `inbox/composer/toolbar.tsx`, `inbox/work/schedule.tsx:88`, `inbox/pending.tsx:135` | A button and the dialog it opens disagree (**Turn into a record** / "Turn this into a record", **View source** / "Message Source", **Add a Link** / **Add link**, **Change** / **Change the Time**); **Keep editing** where nothing is being edited | One name each |
| M15 | `inbox/composer/new-message.tsx:202`, `inbox/folder-rail.tsx:228`, `inbox/index.tsx:400` | "Connect your mailbox under Comms → Setup" (the tab is **Email Setup**); "sync the mailbox" with no sync button here; **Set up my mailbox** reloads the whole app | Name the tab; route in place |
| M16 | `inbox/thread-view.tsx:905`, `inbox/work/schedule.tsx:137`, `inbox/composer/attachment-tray.tsx:105`, `inbox/pending.tsx:352` | Helper paragraphs printed on the page | Behind the ⓘ or deleted |
| M17 | `inbox/**` | Sentence-case buttons: **Set up my mailbox**, **Send again**, **Create a new one**, **Link it**, **Make it an email** | Title Case |
| M18 | `inbox/composer/toolbar.tsx:136` | The link button with no text selected adds nothing (to confirm on screen) | Insert the address as the text |

## Client Inbox (`/comms/clients`)

| # | Where | What a person meets | Fix |
|---|---|---|---|
| I1 | `features/comms/client-inbox.tsx:73,173`, `src/modules/portal/portal_chat.repo.js:291` | **Waiting** means "nobody on the team has opened it": one look clears it for everyone, and "every client has an answer" can be false | Answer Q4 |
| I2 | `features/portal/client-chat-panel.tsx:407,738` | A read-only role is given the reply box and **Send by email**, then refused | Ask for the grant |
| I3 | `features/portal/client-chat-panel.tsx:416` | **File on a quote request** is offered with Sales at view; it needs edit | Ask for the grant |
| I4 | `client-inbox.tsx:259,275`, `src/modules/portal/portal_client.controller.js:175` | A client past the list's end opens as "Conversation" with a "?"; "Pick a conversation to start" over a list of clients; a bad link shows developer words | Load the client's name; "Pick a client"; plain words |
| I5 | `features/portal/client-message-delivery.ts:73`, `client-chat-tools.tsx:234`, `client-message-email.tsx:133`, `client-chat-panel.tsx:121,156` | Em dashes on screen ("Read in the portal by X — no email needed"); a photo pressed downloads instead of opening | A colon; open it |
| I6 | `features/portal/**` | Dialog titles in sentence case: "Share a location", "Send this message by email" | Title Case |

## Calls (`/comms/calls`)

| # | Where | What a person meets | Fix |
|---|---|---|---|
| C1 | `features/comms/call/call-record.tsx:178`, `call/summary-draft.tsx:171` | A missed, declined or cancelled call shows "Transcribing the call…" for ever and asks the server every 15 seconds | Nothing was recorded: say so |
| C2 | `call/call-record.tsx:46`, `src/modules/smartcomm/smartcomm.routes.js:290`, `call/call-labels.ts:106` | **Re-run part N** shows for anyone with Settings at view; it needs edit and having been on the call. "An administrator can re-run those minutes" is untrue | Ask for edit; say who can |
| C3 | `call/summary-draft.tsx:99,114` | **English** / **French** rewrites the draft and throws away edits not yet sent, with no warning | Ask first |
| C4 | `call/summary-draft.tsx:119,141,160` | Every failure says "Try again", also when trying again can never work ("already sent", "rewritten 6 times") | The server's reason |
| C5 | `call/summary-draft.tsx:317` | An emptied key point greys **Send** with no reason | Drop empty rows |
| C6 | `call/summary-draft.tsx:55,169`, `call/summary-draft-state.ts:467` | "Transcribed from the call recording" over no draft; a refusal reads "Transcribing…" for ever; a rewrite after an error never shows | Show only with a draft; an error state; rewrite from an error |
| C7 | `features/comms/comms-live.tsx:211,247` | The same failure twice shows its message once, then nothing; a busy line says "Could not connect the call" | Each attempt; "That person is already on a call" |
| C8 | `call/call-record.tsx:186,222` | On a phone a call shows no date, length or outcome; the other person keeps reading "The caller reviews and sends the summary" after it was sent | The line on a phone; "Sent to your conversation" |
| C9 | `call/call-labels.ts:31,34,57` | Three outcomes have no French | French added |
| C10 | `client/public/push-handler.js:144`, `call/call-overlay.tsx:78`, `call/active-call-bar.tsx:43` | "Missed call — {name}" on the phone's lock screen; em dashes read aloud | A colon |
| C11 | `call/call-record.tsx:115`, `call/summary-draft.tsx:253` | "Transcripts are long; open it when you need it." printed; a note on key points printed | Delete; behind the ⓘ |
| C12 | `call/calls-list.tsx:71`, `call/summary-draft.tsx`, `call/call-summary-card.tsx:145`, `call/pinned-call-summary.tsx:54`, others | Sentence-case chrome: **Call settings**, **Send to conversation**, **End call**, **Show transcript**, **Key points**, "Call summary" | Title Case |
| C13 | `call/ring-surface.ts:62`, `call/call-parts.tsx:28` | "summarized" and "summarised" | One spelling |
| C14 | `call/call-summary-card.tsx:172` | Who owns a follow-up is chosen and never shown | Show it |
| C15 | `src/middleware/feature-gate.js:32` | A call link with calls off: "Feature 'calls' is off for this tenant" | "Calls are switched off for your company." |
| C16 | `call/call-capabilities.ts:92`, `call/call-provenance.ts:15` | "Connection set-up: Google (STUN).", "provider down", "Callee" | Plain words |

## Email Setup (`/comms/setup`)

| # | Where | What a person meets | Fix |
|---|---|---|---|
| S1 | `features/comms/hub.tsx:46`, `src/modules/mail/mail/mail.routes.js:196` | Operations and Finance hold Email Setup and not Mail: the tab opens on "No permission for MOD-72.view" and a mailbox they cannot connect | Answer Q5 |
| S2 | `features/comms/setup/send-points.tsx:101,119` | **Change** on a sending address always opens on **Default address**: **Save** without touching it resets the address | Open on the current one |
| S3 | `setup/mailboxes.tsx:776,944` | **Save & test** in **Edit Mailbox Settings** closes before a failed test can be read | Stay open on a failure |
| S4 | `features/comms/signatures/index.tsx:45`, `signatures/accent-roles.tsx:319` | Signature templates, **Generate for Staff**, **Card Colours** and **Delivery Check** are offered without Settings (MOD-70), then refused | Ask for the grant |
| S5 | `features/comms/mail-setup-wizard.tsx:256,478`, `features/comms/setup.tsx:199` | **Setup Guide** dead-ends at step 3 for someone who cannot save; it says "Fill in Shared SMTP login below" (the section is **System Email**) | Ask for the grant; name it |
| S6 | `mail-setup-wizard.tsx` | About 40 words of the guide have no French; a bare checkbox | `tr()`; the product's checkbox |
| S7 | `setup.tsx:171,181` | Saving System Email says nothing; **Test** tests what was saved, not what was typed | "Saved."; save first |
| S8 | `setup/my-mailbox.tsx:352`, `setup/mailboxes.tsx:511` | "PENDING", "ERROR", "ARCHIVED" on screen | Words |
| S9 | `setup/my-mailbox.tsx:200` | The connect window's "Step 2 of 3" is hidden behind the ⓘ, with an em dash | In the body |
| S10 | `setup/index.tsx:127`, `setup/mailboxes.tsx:401`, `mail-setup-wizard.tsx:139`, `signatures/gaps-panel.tsx:50`, `setup/my-mailbox.tsx:291`, `components/mail/connect-method-modal.tsx:229`, `components/mail/smtp-sign-in-fields.tsx:83`, `signatures/designer-tab.tsx:236` | Em dashes on screen ("Connected to Microsoft — email", "— none —") | Colons and words |
| S11 | `setup/**`, `signatures/**`, `components/mail/connect-method-modal.tsx:197` | Sentence-case chrome: "Connect your mailbox", "Shared mailboxes you can work", **Connect my mailbox**, **Manage members**, **Save & test**, "Live preview" | Title Case |
| S12 | `setup/mailboxes.tsx`, `signatures/**`, `setup.tsx` | A button and its dialog disagree: **Add Mailbox** / "Add a Mailbox", **People** / "Who Can Work x", **Hand Over** / **Hand it over**, **Edit Motto** / "Motto", **Setup Guide** / "Mail Setup Guide" | One name each |
| S13 | `setup/my-mailbox.tsx:293,298`, `components/mail/connect-method-modal.tsx:284`, `signatures/batch-tab.tsx:255` | "the Mailbox tab" (it is **Mail**), "Use a custom domain (SMTP)" (it means your own mail server), "Send to Them" | The real names |
| S14 | `setup/index.tsx:127`, `setup/mailboxes.tsx:269,392`, `inbox/use-mailbox-ops.ts:49`, `signatures/templates-tab.tsx:418`, `setup/send-points.tsx:242` | Sentences glued from pieces, and English-only names in French | `tv()` and the French names |
| S15 | `setup/mailboxes.tsx:340`, `components/mail/connect-method-modal.tsx:98`, `setup/my-mailbox.tsx:214`, `signatures/designer-tab.tsx:244`, `signatures/accent-roles.tsx:234` | Helper paragraphs printed (eight on the provider chooser alone) | Behind the ⓘ |
| S16 | `setup/undo-window.tsx:163`, `signatures/templates-tab.tsx:430`, `signatures/designer-tab.tsx:199`, `setup/mailboxes.tsx:151,482`, `setup/send-points.tsx:129` | One failure reported twice, in the banner and in a toast | Once |
| S17 | `setup/index.tsx:154`, `components/mail/connect-method-modal.tsx:239,266`, `signatures/**` | Tenant copy names "Platform Console → Integrations" and "Praxis" | "your provider", "outside the app" |
| S18 | `signatures/designer-tab.tsx:135`, `setup/mailboxes.tsx:284` | Any error reads "No staff record linked"; removing a mailbox member has no confirm | The real error; ask first |

## The answers (JBS Praxis)

Asked on 09/12/2026 with AskUserQuestion, recommendation first; every answer was the recommendation.

1. **Videos.** Two: part 1 **Chat and Calls**, part 2 **Mail, Client Inbox and Email Setup**, about nine
   minutes each with a phone segment, as My Workspace.
2. **Chat files (K1).** Anyone in the conversation can download its files, Vault or not. The Vault
   stays closed to them otherwise.
3. **Groups (K4).** A menu on the conversation: anyone may mute, pin or leave; the person who made the
   group renames it and adds or removes people.
4. **Waiting (I1).** A client is waiting until someone on the team replies: the client spoke last.
   Opening a conversation does not answer it.
5. **Email Setup without Mail (S1).** Shows only **My Signature**. The mailbox part is for people
   with Mail.
6. **Labels (M7).** Removed everywhere: Filter, the conversation menu, the empty pane's words.
7. **Mail AI off (M4).** **Summarise**, **Write With AI** and **Dictate** are not drawn, and nothing
   says AI is missing.

Decided in the chat, the code settling them: marking an email read is your own and is allowed at view
(M3); **Re-run part N** is for a settings editor who was on the call, as the server already says, and
the sentence says so (C2); tenant copy says "your provider" and "outside the app", never "Platform
Console" or "Praxis" (S17).
