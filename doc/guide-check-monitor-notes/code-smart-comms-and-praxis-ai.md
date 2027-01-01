# Code check: Smart Comms and Praxis AI

Line numbers of an article are those of the English file; "FR" gives the line of the French file that says the same wrong thing.
Code paths: `comms/` = `client/src/features/comms/`, `ai/` = `client/src/components/ai/`, `fai/` = `client/src/features/ai/`, `asst/` = `src/modules/ai/assistant/`.

---

# CHAPTER 1: SMART COMMS (doc/manual/smart-comms.md)

## Wrong in the article

**S1. Line 787, "Connect Your Mailbox", step 3: Zoho needs the password in Praxis.** (safety promise, most important)
- Says: "With Microsoft or Zoho, you sign in with them: no password is typed in Praxis."
- True: only Microsoft (and Google) send you to their own page. **Sign In with Zoho** opens a window in Praxis that asks for your address and its **Password**.
- Evidence: client/src/components/mail/zoho-connect-form.tsx:138-175 ("Your address and its password. The server settings are filled in for you."); connect-method-modal.tsx:287-290.
- Write: "3. With Microsoft, you sign in on Microsoft's own page: no password is typed in Praxis. With Zoho, a window asks for your **Email Address** and its **Password**, and Praxis fills in the server settings. If your Zoho account asks for a second step when you sign in, use an app password from Zoho Accounts (Security, App Passwords). Press **Connect and Test**."
- FR line 870: same error.

**S2. Line 174: "A file in a message can also be saved to the Vault from its own menu."**
- True: only a PHOTO can. It has no menu: **Save to Vault** is a link under the photo. A document is only downloaded, by pressing it. The link needs the right to edit in Chat.
- Evidence: comms/chat/attachments.tsx:233-262 (photo), 133-186 (document: download only); comms/chat/message-bubble.tsx:483 and 258-259; src/modules/smartcomm/smartcomm.routes.js:214 (`edit`).
- Write: "Under a photo, **Save to Vault** keeps a copy in the Document Vault; the line then reads **Saved to the Vault**. A document has no such link: press it to download it. In **TEST**, the photo goes to the **LIVE** Vault, because Chat is always real."
- FR line 189: same error.

**S3. Line 162: "on a phone, press and hold it".**
- True: a tap. A long press does nothing. Tap the message once: the six faces, the reply arrow and the three dots appear beside it; tap again to hide them.
- Evidence: comms/chat/message-bubble.tsx:289-311 (handler answers a finger tap, no long-press timer).
- Write: "Point at a message (on a phone, tap it once) and press the three dots, **Message actions**:"
- FR (the line just above its table, "appuyez longuement sur le message"): same error. The same phone gesture is also missing from "Read and Answer a Conversation", steps 3 and 4 (line 69-72), which only say "point at".

**S4. Line 166 (table of Message actions): "Reply" is not in that menu.**
- True: reply is the curved arrow beside the faces (**Reply to this message**). The menu holds Forward, Star, Message Info, Message History, Edit, Delete.
- Evidence: comms/chat/message-bubble.tsx:370-379 and the code's own note "so it is not offered a second time inside it" before line 399.
- Write: take the row out of the table, and add before it: "To reply, press the curved arrow beside the faces, not the three dots."
- FR line 181: same error.

**S5. Line 169, Message Info: only on your own messages.**
- Evidence: comms/chat/message-bubble.tsx:404-406 (`mine && onInfo`).
- Write: "**Message Info** | On your own message: who it was **Delivered To**, who it was **Read By**, and who is still **Waiting**".
- FR line 184: same.

**S6. Line 168, Star: "Keeps it in your starred messages, for you only."**
- True: a small star shows on the message, for you only. No screen lists your starred messages, so a reader will look for a list that does not exist (see "The screen is wrong", SW1).
- Evidence: comms/chat/message-bubble.tsx:402, 510; the server route exists (smartcomm.routes.js:103) but nothing in `client/src` calls it.
- Write: "Puts a small star on the message, for you only, so that you see it again when you scroll. There is no list of starred messages."
- FR line 183: same.

**S7. Line 170-172, Message History on a deleted message.** On an EDITED message it is in the menu; a DELETED message has no menu: **Message History** is a link inside "This message was deleted".
- Evidence: comms/chat/message-bubble.tsx:352 (no rail when deleted), 407-409, 461-467.
- Write: "On an edited message it is in this menu; on a deleted one, press **Message History** beside **This message was deleted**."
- FR (same row): same.

**S8. Line 27: "The number beside the title counts the ones with messages you have not read."**
- True: it is the total number of unread MESSAGES, not of conversations.
- Evidence: comms/team-chat.tsx:527 (adds up `unread`), 661-663.
- Write: "The number beside the title is how many messages you have not read, in all your conversations together."
- FR line 27: same error.

**S9. Line 29: "Finds a conversation by ... or a word in its messages."**
- True: by the person's name, the group's name, its description (topic), or a word of the LATEST message shown in the list. Older messages are not searched.
- Evidence: src/modules/smartcomm/smartcomm.repo.js:148-152 (name, partner, topic); comms/team-chat.tsx:592-606 ("the screen also matches the last message's preview").
- Write: "Finds a conversation by a person's name, the group's name or a word of its latest message. It does not search older messages."
- FR line 29: same error.

**S10. Line 30: "A dot before a colleague's name means they are online now."**
- True: every direct conversation has a dot. Green = online, grey = not. When the colleague is offline, the line under the name reads "Last seen ..." in place of the message's first words.
- Evidence: comms/team-chat.tsx:358-365, 287, 297-301; comms/presence.ts:70-90.
- Write: "The dot beside a colleague is green when they are online now and grey when they are not; the line under the name then says when they were last seen."
- FR line 30: same error.

**S11. Line 253: "Search for a colleague by name or job title."**
- True: by name or email address. A job title finds nobody ("No one matches.").
- Evidence: src/modules/smartcomm/smartcomm.repo.js:935-940 (`full_name`, `email`); comms/chat/people-picker.tsx:59-72.
- Write: "2. In **Search colleagues**, type a name or an email address, and tick the person."
- FR line 277: same error ("par son nom ou son poste").

**S12. Filter, Arrange By, Select all conversations, Conversations: names a sighted reader cannot find.** (lines 534 to 536, and line 697, step 1 of "Act on Several Conversations")
- **Select all conversations** is never written on the screen: it is the empty box at the top left of the list (comms/inbox/thread-list.tsx:589-597, `sr-only`), and it is there only for a role that may edit in Mail.
- **Arrange By** is the heading INSIDE a menu. The button reads **By Date** (or the order in use): comms/inbox/thread-arrange.tsx:97-102.
- **Filter** reads **Filter: Unread** once one is chosen (thread-filter.tsx:77).
- Write: "The box at the top left of the list | Ticks every conversation on the page, to act on them together" and "**By Date** | Opens **Arrange By**, which puts the whole folder in order by ...".
- FR lines 588, 589, 767: same.

**S13. Line 571, Mail, "Conversation actions": "Delete for ever in Trash".** It is also there in **Spam**, and only for a role that may delete in Mail.
- Evidence: comms/inbox/index.tsx:660-663; thread-view.tsx:1143-1151.
- Same row, "**Move to** a folder": the choices are exactly **Move to Inbox**, **Move to Spam** and **Move to Trash** (thread-view.tsx:106). No other folder can be chosen. **Turn Into a Record** is not shown once the conversation is linked to a record (thread-view.tsx:1135).
- Write: "**Move to Inbox**, **Move to Spam** or **Move to Trash**, ... and, in **Spam** and **Trash**, **Delete for ever**".
- FR line 630: same.

**S14. "Act on Several Conversations", step 2: "such as Archive, Mark Read or a folder", and step 3.**
- True: the buttons are **Mark Read**, **Mark Unread**, **Move to Inbox** (in Spam, Trash and Archive), **Archive**, **Move to Spam**, **Move to Trash**, and **Delete for ever** in Spam and Trash. **Empty Spam** / **Empty Trash** show only when NOTHING is ticked, and need the delete right, which the section's `needs="MOD-72 edit"` does not say.
- Evidence: comms/inbox/thread-list.tsx:419-426, 600-660; comms/inbox/index.tsx:627-630.
- Write: "3. In **Spam** or **Trash**, with nothing ticked, **Empty Spam** or **Empty Trash** deletes everything in that folder for ever. Your role must be allowed to delete."
- FR: same.

**S15. Line 609, "Write an Email", step 6: Send Later stops halfway.**
- Says the email waits until the time you chose. True: **Send Later** opens **Send At**; you choose the time or **Their Morning (09:00)**, press **Schedule**, and the **Send** button itself then reads **Schedule**: the email is queued only when you press that.
- Evidence: comms/inbox/composer/index.tsx:1404-1421, 1457-1484; comms/inbox/work/schedule.tsx:85-147.
- Write: "To send it later, press the small arrow beside **Send**, then **Send Later**. Choose the time in **Send At** and press **Schedule**. The main button now reads **Schedule** too: press it. Until you do, nothing is planned. The email waits in **Outbox**, marked **Waiting**, and **Cancel** there stops it."
- FR line 673: same gap.

**S16. Line 606, "Write an Email", step 4, Write With AI.** It does not turn your words into an email when pressed: it OPENS a panel. You then press **Write It for Me** (empty email), **Rewrite in This Tone** (words already typed) or, for a reply, **Draft a Reply**. Both the button and **Dictate** are missing when your administrator has not turned Mail's AI on.
- Evidence: comms/inbox/composer/index.tsx:1202-1240, 1319-1345; comms/inbox/work/assist.tsx:279-340.
- Write: "4. To let the AI write it, type what you want to say, press **Write With AI**, choose a **Tone**, then press **Rewrite in This Tone** (or **Write It for Me** when the email is empty). Read it before you send. If you do not see **Write With AI**, your company has not turned it on."
- FR: same.

**S17. Line 816, "Manage the Company's Mailboxes", step 3: Status has more than three values.**
- True: **Healthy**, **Needs a Look**, **Not Working**, **Not Verified**, **Waiting for First Sync**, **Paused**, **Retired**. **Mailbox actions** also begins with **People**.
- Evidence: comms/setup/health-pill.tsx:24-32; comms/setup/mailboxes.tsx:545-565.
- FR lines 910-915: same.

**S18. Line 742 and 765, Client Inbox, after step 4 and "Conversation Info": "Account manager".** The heading on the screen is **Account Manager** (client/src/features/portal/account-manager.tsx:151, 308). And line "No account manager: Ask your administrator to set one in the client's record": whoever may answer in the Client Inbox can do it there, with **Assign**.
- Evidence: account-manager.tsx:92 (`can("edit", "MOD-64C")`), 178-182.
- Write: "Nobody looks after this client, so the whole client inbox team is told. | Press **Conversation Info**, then **Assign** under **Account Manager**, and choose a colleague who can sign in."
- FR lines 819-820 and 845: same.

**S19. Line 764, Client Inbox message "No conversations: No client has written yet."** Under **Mine** it means none of YOUR clients has a conversation.
- Evidence: comms/client-inbox.tsx:182-183.
- Write: "There is nothing under the button you pressed. Under **Mine**, none of your clients has written. | Press **All**."
- FR line 844: same.

**S20. Line 340, messages of Clean Up and Send.** The note on the screen is longer and answers the reader's worry: "This month's AI budget is used up. Nothing was sent: your words are still in the box, and Send still works." Say "begins with" or quote it whole. Missing beside it: "You have cleaned up many messages in the last minute." (wait a minute, or send as it is).
- Evidence: comms/chat/clean-up-failure.ts:5-22. FR line 373: same.

**S21. Line 347: "This auditor's access has ended."** The screen gives the date: "This auditor's access ended on 12/12/2026. The conversation is kept, read only." (comms/team-chat.tsx:1845-1847). FR: same.

**S22. Line 335, "Couldn't send that message. Your draft is still here."** is rare. What a first-timer meets is the message itself, in the conversation, marked **Not sent**, with the reason, **Retry** and **Delete** (comms/chat/message-bubble.tsx:532-538; composer.tsx:534-538 uses the sentence only when the server says nothing). The table of line 81 should add **Delete**: "Press **Retry**, or **Delete** to drop it." FR: same.

**S23. Line 152, voice note: "speak, then send it".** There is no **Send** while recording. Press the tick, **Stop and send**, or the cross, **Cancel**. It stops and sends by itself at two minutes.
- Evidence: comms/chat/voice-recorder.tsx:36-39, 183-193, 223-243. FR line ~167: same.

**S24. The Calls List, Summary column.** On a call between two people, **Summary to Review**, **Summary Sent** and **Update Available** show only to the person who CALLED. The one who was called sees an empty cell and may think something is missing.
- Evidence: comms/call/call-labels.ts `summaryBadge` (`if (!isCaller ...) return null`). The **Outcome** column can also read **Ringing** and **In progress**.
- Write: add "These show on the calls you made."

## Missing from the article (steps or refusals a first-timer will meet)

- **Sending (line 67).** The article never says how: "Press **Send**, or the Enter key. Shift and Enter start a new line. **Send** appears once you have typed; before that, a microphone is in its place." (comms/chat/composer.tsx:869-891, message-editor.tsx:136-169)
- **The drawer on a phone (line 41).** "On a phone, press **Quick actions**, then **Messages**." **Keep Open** is not on a phone. (components/quick-actions.tsx:181-199; comms/drawer/comms-drawer.tsx:351)
- **The New button on a phone and in the drawer** is a plus sign only. (comms/team-chat.tsx:672-681)
- **Removed from a group while you look at it:** "That conversation is not open to you. You may have been removed from it." (team-chat.tsx:636). The article has only "You are not in this conversation."
- **Microphone refusals of a voice note:** "Microphone access was refused. Allow it in your browser settings, or type instead.", "That was too short to send. Hold on a moment longer.", "This browser can't record audio. Type your message instead." (comms/chat/voice-recorder.tsx)
- **A second mailbox.** Once you have one, the button reads **Add Mailbox**, not **Connect My Mailbox**, and the window offers **Make this my default**. (comms/setup/my-mailbox.tsx:659, 707)
- **Sign In with Google** is a fourth choice when the company has it on. (components/mail/connect-method-modal.tsx:168, 261-280)
- **Blocked email.** Praxis can stop a send with **This send is blocked.** and the question "Why are you sending it anyway?". Write: "Read the reason. If you are sure, say why in a sentence: it is kept for ever in the audit log with your name." (comms/inbox/work/guardrails.tsx:189-214)
- **Wrong or dead addresses:** "Add at least one recipient."; "“...” is not an email address"; "... has hard-bounced: the mailbox does not exist." (composer/index.tsx:858-876, 1360-1375)
- **A colleague is already answering:** "... started replying to this conversation. You can carry on: this is a heads-up, not a lock on the reply." (composer/index.tsx:1349)
- **Cancel too late:** "Too late: that message has already left."; **Cancel** exists only while the email is **Waiting**. (comms/inbox/pending.tsx:313-336, 430)
- **Trying to send again what may have left:** "Send this email anyway?" with "If you send it too, the email goes out twice." (pending.tsx:298-301; composer/index.tsx:754-759)
- **When Nobody Answers:** the reminder is only for conversations linked to a client, a lead or an operations file, and not for mail in **Notices**. Your company can change the 48 hours or switch it off. (src/modules/mail/triage/silence.service.js, query `SILENT` and `sweep`)
- **No mailbox connected, in Mail:** "No mailbox is connected to your account yet." with **Set Up My Mailbox**; **Compose** cannot be pressed. This is the first thing a newcomer sees in Mail. (comms/inbox/index.tsx:586-591, 738)
- **Group calls.** They also end at 30 minutes, with **5 minutes left** then **1 minute left**. Refusals: "This call is full (8 people)."; "... has an old version open, so nobody can be added to this call. After the call, ask them to press Reload."; "All group calls are in use. Try again in a few minutes."; "The host muted you"; "The host has locked the microphones." (comms/call/group-stage.tsx:247-264, group-view.ts:101; smartcomm.group-call.*.js)
- **Calls: other messages to meet:** "Praxis is not connected. Check your connection and try again."; "The microphone could not be opened"; "Call ended"; "Call cancelled"; "Missed call: ..." (comms/call/call-trouble.ts:12-32, call-toasts.ts:17-32)
- **Group roles:** **Add People**, photo, name and description also need the right to edit in Chat, not only to be owner or admin. (comms/chat/group-info.tsx:319)

## Nobody explains (ready to paste)

Chat
1. **Online, last seen, typing.** "Under a colleague's name you read **Online now**, or when they were last seen. While they write, a line says that they are typing."
2. **Load Earlier Messages / Load More Conversations.** "Older messages and conversations come a page at a time: scroll up, or press **Load Earlier Messages**. If they do not come, press **Try Again**."
3. **Replying to / Editing message.** "Above the box, a strip shows the message you are answering or changing. Press **Cancel** or the Esc key to stop. In an empty box, the up arrow opens your last message to correct it."
4. **Hide preview.** "When you paste a web address, Praxis shows a small picture of the page under your message. Press **Hide preview** to send the address alone."
5. **Voice note player.** "Press play to listen. **Playback speed** makes it faster. **Transcribe** writes its words out; once it is done, **Show Transcript** shows them. If the words look wrong, choose the language that was spoken and try again." (chat/voice-note.tsx:460, 669-743)
6. **A record card you cannot open.** "You don't have access to this record: the card is **Locked**. Ask the person who sent it to tell you what you need."
7. **Forward.** "Tick the conversations under **Forward to**, then press **Forward to 2 conversations**. The message is marked **Forwarded**."
8. **Task card states.** "**This task is yours**: you took it. **With ...**: a colleague has it. **Sent to 4 people, nobody has it yet**: it is free, press **Take It**."
9. **Photos and Files window.** "**Previous** and **Next** go from photo to photo; **Show in Chat** goes to the message that carried it."

Client Inbox
10. **Add to the Reply** holds four things, not one: "**Photo or Document** attaches a file. **Share a Location** sends where you are now: allow the location in your browser, name the place, and press **Send Location**. **Emoji** adds one. **Quick Replies** inserts a sentence you saved, and **Add phrase** saves a new one." (portal/client-chat-tools.tsx:94-116)
11. **Send reply.** "The button is **Send reply**; it takes the place of the microphone once you have typed." (client-chat-panel.tsx:895-900)
12. **Send by Email.** "Point at one of your answers and press the envelope, **Send by Email**, to send it to the client's people as an email too. Under your answer, a line says who read it in the portal, who was emailed, and who will be emailed if they have still not read it." (client-chat-panel.tsx:324-344; client-message-delivery.ts:60-79). Refusal: "Nobody at the client can see this conversation yet: give them portal access first."
13. **File on a quote request.** "Under a file the client sent, **File on a quote request** puts it on the quote request it belongs to." (needs Sales edit; client-chat-panel.tsx:286-295)
14. **Also Notify.** "In **Conversation Info**, **Add a Person** under **Also Notify** adds colleagues who are told when the client writes, with the account manager and the CEO."

Calls
15. **Allow This Device to Ring for Calls.** "The first time, Praxis asks to ring on this device even when it is closed. Press **Allow Calls to Ring Here**, then accept in the browser. On an iPhone or iPad, first add Praxis to the home screen." (call/call-ring-prompt.tsx:88-107)
16. **The call's record.** "It says who called whom and how it ended. **Open the Conversation** goes back to the chat. If some minutes are missing, they are listed, and a settings administrator who was on the call can press **Re-run Part 2**."
17. **Summary follow-ups.** "**Nobody Named** means Praxis did not hear who promised it: choose **You** or **Them**."
18. **Full Screen / Make Larger on a shared screen**, and **Share Again** after a cut: "Press **Full Screen** to see the shared screen bigger. If the sharing stops, the person who shared presses **Share Again**."
19. **Tap to Hear.** "Your browser is holding the sound back. Press **Tap to Hear**."

Mail
20. **The warning about a sender.** "**Check This Sender** and **Likely Impersonation** mean that the address is not what it seems. Do not pay and do not change any bank details because of this email until you have phoned the person on a number you already know. **Not Verified** is normal for a first contact." (inbox/work/guardrails.tsx:50-70). This is the one a first-timer most needs.
21. **Always Show From ... and Trusted Senders.** "**Always Show From ...** loads this sender's pictures from now on. The senders you trust are listed in **Email Setup** under **Trusted Senders**, with **Remove**."
22. **Search words.** "Besides plain words: `from:` a sender, `to:` a recipient, `subject:` a word of the subject, `has:attachment` for files. Put a phrase between quotation marks."
23. **Flag.** "Press the flag on a conversation to find it again with **Filter**, then **Flagged**." (needs edit)
24. **Dictate, Tone, Brief..., Translate** in the AI panel. "**Dictate** writes what you say. **Tone** chooses how formal it is. **Brief…** lets you say in a few words what the email must say. **Translate** puts your text in English or French."
25. **The line of letters under the email box:** "**Cc** sends a copy, **Bcc** sends one that the others cannot see. **Sign As** chooses **Team**, or **Team + Me**, from a team mailbox." (composer/index.tsx:1071-1113)
26. **/ in the email.** "Type / to insert an invoice, a quotation, a shipment status, your bank details or a saved text from Praxis." (composer/index.tsx:355; src/modules/mail/mail/mail.commands.js:150-350)
27. **Attach, and a file that is too large.** "Press the paperclip, **Attach**, or drop the file on the email. A bar shows the size used. For a large file, press **Send ... as a Link**: the person downloads it from a safe link that expires." (composer/attachment-tray.tsx:83-185)
28. **The note after Send.** "**Sending in 10s** with **Undo**: press **Undo** and the email goes back to your drafts." Your administrator chooses how long it lasts. (composer/undo-toast.tsx:76-103)
29. **Outbox states.** "**Waiting**: not sent yet, you can **Cancel** it. **Going Out** and **Sending**: too late to stop. **Did Not Send**: read the reason, put it right, **Send Again**." (pending.tsx:218-245)
30. **Link to a File or Client.** "Praxis proposes matches, from **Strong Match** to **Weak**. Press **Link It** or **Not a Match**. To choose yourself, press **Link It Myself**. **Unlink** undoes it." (work/binding.tsx:56-269)
31. **Turn Into a Record.** "Choose what the email becomes: a lead, a quote request, an enquiry, a support ticket, a task or a purchase request. The form opens filled in: nothing is created until you save it there. If Praxis says **This may already exist.**, press **Attach to This**." (work/convert.tsx:55-61, 151-196)
32. **Filed as a notice: ...** "says why Praxis put the email in **Notices**."
33. **Load Older.** "Press it at the bottom of the list for older conversations."

Email Setup, tab Company Mail (administrators). The article stops at **Sending Addresses**; four more parts of the tab have no word anywhere in the Help Center (searched every chapter). (comms/setup/index.tsx:318-325)
34. **Undo Window.** "How long **Send** waits before an email leaves, so that **Undo** can stop it: off, or 5 to 30 seconds. It applies to everybody."
35. **System Email.** "The mailbox Praxis itself writes from: password resets, reminders, alerts. Type the server your provider gave you, press **Save**, then test it. **Setup Guide** helps." (comms/setup.tsx:209-354)
36. **Signatures.** "**Layout** chooses the look of everybody's email signature. **Edit Motto**, **Edit Notices** and **Choose Addresses** change its texts. It changes on everybody's next email." (signatures/templates-tab.tsx:414-508)
37. **Generate for Staff, Card Colours, Delivery Check.** "**Generate for Staff** downloads several people's signatures, or emails one to its owner. **Card Colours** sets the colours. **Delivery Check** tests, step by step, that the picture reaches the people you write to, and names the step to fix." (signatures/index.tsx:57-90)
38. **Limits and Hand Over** are named and not explained. "**Limits**: how many emails an hour and a day this mailbox may send; the rest waits for the next hour. **Hand Over**: turns the mailbox of somebody who has left into a team one. The team can then read all of that person's mail, and your name is recorded." (mailboxes.tsx:349-428)
39. **Access levels under People.** "Before you press **Add Someone**, choose the **Access Level for the Next Person You Add**: read only, can send, or manager." (mailboxes.tsx:258-268)
40. **Sending paused until ...** "The mailbox sent its daily or hourly limit. What is left goes by itself at that time." (my-mailbox.tsx:425)

Signature
41. **No staff record linked** and **A different number is on your signature**, with **Use My Staff Record**: "Your signature shows an old number. Press **Use My Staff Record** to show the one HR has." (signatures/designer-tab.tsx:291-314)

## The screen is wrong (report only)

- **SW1. Chat, Star.** Message actions, **Star**. It says nothing and stars a message, but no screen ever lists the starred ones, though the server can. It should have a "Starred Messages" list, or the button should go. comms/chat/message-bubble.tsx:402; smartcomm.routes.js:103.
- **SW2. Email Setup, My Mailbox, connect.** The button shows to a role with create OR edit in Mail, but the server asks for EDIT for Microsoft and Google and for CREATE for one's own server and Zoho. A role with only one of them is offered a route and refused at the end. Should ask for the same right everywhere. comms/setup/my-mailbox.tsx:556; src/modules/mail/mail/mail.routes.js:123-129, 158. (Only for custom roles.)
- **SW3. Email Setup.** The card says **Sign In with Zoho** and the window it opens says "Sign in with Zoho". Should be the same capitals. connect-method-modal.tsx:287; zoho-connect-form.tsx:138.
- **SW4. Smaller capitals:** "File on a quote request" (client-chat-panel.tsx:293 and sales/file-on-quote-request.tsx:84), "Send reply" (i18n-dict.ts:26866), "Run the check", "Run and upload a test image", "Export selected as ZIP" (signatures/delivery-tab.tsx:120-123, batch-tab.tsx:175) should be Title Case like every other button.
- **SW5. Chat, Save to Vault.** In **TEST** the link writes to the **LIVE** Vault and says so only afterwards (message-bubble.tsx:258-259). It should say so before.

---

# CHAPTER 2: PRAXIS AI (doc/manual/praxis-ai.md)

## Wrong in the article

**P1. Line 23: "It starts a new conversation each time you open it."** (the most misleading line of the chapter)
- True: the panel opens EMPTY, but your first question joins your latest conversation, and Praxis remembers what was said there. Only **New Conversation** starts a separate one.
- Evidence: ai/thread.ts:325-331 (sends no conversation id), 517-530; src/services/ai/orchestrator.service.js:301-313; asst/assistant.repo.js:66-78 (`currentConversation`).
- Write: "It opens empty, ready for a question. What you ask joins your latest conversation, and Praxis still remembers it. To start a separate one, press **New Conversation** first."
- FR line 23: same error. Also PW1 below.

**P2. Lines 82, 90, 92, 93: Spaces do not sort or keep conversations.**
- Says: conversations are "sorted by Space", **New Conversation** starts one "in the Space you have chosen", a Space "keeps its conversations together", the list is "Your conversations in this Space".
- True: choosing a Space only points your NEXT question at that area. The list always shows ALL your conversations; only the search box narrows it.
- Evidence: fai/history-rail.tsx:180-191; fai/workspace.tsx:446-447; asst/assistant.repo.js:195-210 (no Space in the query).
- Write: line 82 "keeps every conversation you have had with Praxis, newest first"; line 90 "Starts a new, empty conversation"; line 92 "**All My Work**, then one Space for each area your role can open. Press one before you ask, and Praxis answers about that area. It does not hide your other conversations"; line 93 "Your conversations, newest first, under **Pinned**, ...".
- FR lines 84, 93, 95, 96: same error.

**P3. Line 93, bold "Conversations".** No such heading is visible; it is for screen readers only (fai/history-rail.tsx:450-453). Write: "The list under **Spaces**". FR line 96: same.

**P4. Line 143: "Good answer, Bad answer: Tells your administrator how the answer did."**
- True: nobody in the company is told and no screen shows it. It is stored with the question and the answer, and Praxis AI uses it.
- Evidence: asst/assistant.controller.js:347-360; read only at orchestrator.service.js:551; no screen in `client` or `platform-console` reads it.
- Write: "Keeps your opinion of this answer, with the question and the answer, to improve Praxis AI. Nobody is told, and the answer does not change. If a figure is wrong, tell your administrator yourself."
- FR line 149: same error.

**P5. Line 144: "Ask again: Asks the same question again".** Only on the LAST answer; on older ones it is greyed. And on a conversation you reopened it does nothing (PW2).
- Evidence: ai/turn.tsx:617-624; ai/thread.ts:502-514.
- Write: "On the last answer, asks the same question again. In a conversation you have just reopened, type the question again instead."
- FR line 150: same.

**P6. Lines 176-184, Record tab: "The record you opened from an answer".**
- True: pressing a **Based on** entry leaves the page and opens that screen. Only pressing a line in the **Sources** tab fills **Record**.
- Evidence: ai/turn.tsx:476-492; fai/right-pane.tsx:192-195.
- Write: "The record you pressed in **Sources**, and the screen it lives on, with **Open** to go there".
- FR line 188: same error.

**P7. Line 105: "the answer mode ... Press it to change it."**
- True: on a computer the modes stand side by side: press the one you want. Only on a phone, inside a conversation, is it one button that goes to the next mode at each press.
- Evidence: ai/composer.tsx:444-490, 265-270, 495-512.
- Write: "The modes are side by side under the question box: press the one you want. On a phone, once a conversation is open, one button shows the mode in use; each press goes to the next."
- FR line 108: same.

**P8. Line 130, suggested questions.** They show only under the last answer, and only for the first two answers of a conversation (ai/answer-pages.tsx:237; orchestrator.service.js:1128). Write: "Two or three next questions, under the first answers of a conversation. Press one to ask it." FR line 135: same.

**P9. Line 225: "The change is saved, and the card says so."**
- True: the card goes away. A short green line takes its place, such as "create task: done", and Praxis may prepare the next step as a new card.
- Evidence: ai/turn.tsx:303-315; ai/thread.ts:629-645.
- Write: "4. Press **Confirm**. The card closes, and a green line says that it is done. If Praxis then shows another card, that is a new change: check it too, or leave it."
- FR: same.

**P10. Line 243: budget message.** The real text is longer and more useful: "Praxis AI is unavailable: this month's AI budget for your organisation is used up. It starts again on 01/02/2027, or ... can raise it in AI Control, Settings." (src/modules/ai/governance/governance.service.js:256-272). Write the message as on the screen; What to do: "Ask one of the people it names, or wait for the date it gives." FR line 256: same.

**P11. Line 183: "A tab with nothing in it yet says so."** The tab is grey and cannot be pressed; the words show only when you point at it (fai/right-pane.tsx:128-146). Write: "A grey tab has nothing in it yet." FR line 191: same.

**P12. Line 242, "switched off for your company".** When it is off, the **Praxis AI** button and page are not there at all (components/quick-actions.tsx:163; fai/workspace.tsx:345). The message shows only if it is switched off while you have it open. Add: "If you do not see **Praxis AI** anywhere, it is switched off, or your role does not have it." FR: same.

## Missing from the article

- **Opening the page:** it reopens your latest conversation by itself. A new one greets you and offers four ready questions: **What needs me today?**, **Overdue Receivables**, **Open Operations Files**, **Waiting on My Approval**. A first-timer should be told to press one. (fai/workspace.tsx:672-745; ai/context.tsx:391-407)
- **A failed answer** is red, with **Try again**, which asks the question again. (ai/turn.tsx:329-338)
- **After a refused Confirm:** correct the card and press **Confirm** on the card; do NOT press **Try again**, which asks the whole question again (PW3).
- **Buttons under an older answer** show only when you point at it. (ai/turn.tsx:588-597)
- **No microphone button:** some browsers cannot dictate, and the button is then absent. (ai/composer.tsx:273)
- **Deleting the open conversation** is confirmed with **Delete conversation**, and leaves you in a new, empty one.
- **Messages to add to the table:**

| Message | What to do |
|---|---|
| Praxis AI is temporarily unavailable, we're on it. Please try again in a few minutes. | Wait, then press **Try again** (llm.service.js:775) |
| Praxis AI cannot answer right now: no AI provider is working. | Tell your administrator (lib/ai-api.ts:371) |
| The assistant took too long to answer. | Ask a narrower question: one client, one month |
| I cannot help with that request. If you think this is a mistake, rephrase the question or ask an administrator. | Ask in other words (llm.service.js:790) |
| Too many attempts. Please try again later. | You asked about 20 questions in a minute. Wait a minute |
| Something went wrong on our side. Please try again. | Press **Try again** |
| This is switched off for your company. | The part the change belongs to is off. Ask your administrator (action-authz.js:112) |
| No speech was heard. Tap the microphone and speak again. | Speak closer to the microphone (ai/speech.ts:112-133) |
| No microphone was found on this device. | Plug one in, or type |
| No conversation matches that. | Change or clear the search |

## Nobody explains (ready to paste)

1. **Show conversations / Hide conversations, Show answer panel / Hide answer panel.** "Two buttons at the top fold the list on the left and the panel on the right, to give the answer more room. The panel opens by itself when an answer has a table or is long." (fai/workspace.tsx:279-313, 478-533)
2. **Width of the side panel.** "On a computer, drag its left edge to make it wider." (components/praxis-drawer.tsx:254-262)
3. **Scope this question to.** "Under the question box, choose the area your question is about, such as Finance. In the side panel it follows the screen you are on." (ai/composer.tsx:414)
4. **Viewing ...** "Praxis tells you which screen or record it is looking at. Press the cross to ask about something else; it comes back when you change screen." (ai/composer.tsx:140, 184)
5. **CSV and sorting.** "Press a column's heading to sort the table. **CSV** downloads that one table; **Excel** downloads them all. **Read from the first 5,000 records.** means that there were more: ask for a shorter period." (fai/right-pane.tsx:498-546)
6. **+ Add a Line and Remove** on an invoice or order card. "Add or take out a line before you press **Confirm**." (components/action-form.tsx:359-375)
7. **Spoken Language.** "Choose the language you are going to speak before you press the microphone."
8. **The date and number of messages** on each line of the list: what they are.

## The screen is wrong (report only)

- **PW1. Side panel.** Opens empty and looks like a new conversation, but the first question joins the latest one, with its memory. The code's own note says that each opening is a new one. It should start a new conversation, or show the one it joins. components/praxis-drawer.tsx:22-28 against ai/thread.ts:260-267, 325-331.
- **PW2. Ask again.** In a reopened conversation the button looks alive and does nothing. Worse: after you move from one conversation to another, it sends the last question of the PREVIOUS conversation into this one. It should ask the question above the answer. ai/thread.ts:502-514, 532-539.
- **PW3. Try again after a refused Confirm.** It asks the question again instead of confirming again. The refused card should carry **Confirm** alone. ai/thread.ts:648-652; ai/turn.tsx:329.
- **PW4. The list of conversations.** When it cannot be loaded, it says "No conversations yet. Ask something to start one.", so a person believes that everything is lost. It should say that it could not load, with **Try Again**. ai/thread.ts:558.
- **PW5. Good answer / Bad answer.** Nobody can read what people press. An administrator should have a list, or the buttons promise nothing. asst/assistant.controller.js:347-360.
- **PW6. Record tab, empty text:** "Click any source under an answer to preview the record…". Pressing it there leaves the page. Should be "Press a line in Sources to see the record here." fai/right-pane.tsx:608. (Hard to reach, low.)
