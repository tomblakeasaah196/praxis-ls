---
title: Smart Comms
area: comms
summary: Chat and call your colleagues, read and answer your work mail, answer your clients, and set up your mailbox and signature.
covers: client/src/features/comms, client/src/components/mail, client/src/features/settings/device-ring-card.tsx
---

Smart Comms is where your company talks: to each other in **Chat** and **Calls**, to the outside world in
**Mail**, and to your clients in the **Client Inbox**. **Email Setup** connects your mailbox and builds
your email signature. Everyone sees the tabs their role allows, so you may not have all five. **Calls** is also missing when
your company has switched calls off.

Chat, Calls and Mail are always your real conversations, whether the switch at the top says **LIVE** or
**TEST**: a colleague is the same colleague in both. The Client Inbox and Email Setup follow the switch,
so in **TEST** they show the sample clients and the test settings.

## Chat {#sc-chat screen=/comms}

Chat is your company's own messaging: a direct conversation with one colleague, or a group with several.
You can send text, files, records from Praxis and voice notes, and call a colleague from your direct
conversation with them.

![Chat, with your conversations on the left](shot:sc-chat)

| Part | What it shows |
|---|---|
| The tabs | **Chat**, **Mail**, **Client Inbox**, **Calls** and **Email Setup**: the ones your role can open |
| **Chats** | Your conversations, newest first. The number beside the title is how many messages you have not read |
| **New** | Starts a direct conversation or a group ([Start a Conversation](#sc-chat-new)) |
| **Search conversations** | Finds a conversation by a person's name, the group's name or a word in its messages |
| A conversation | The person or group, the time of the last message, its first words, and a count of what you have not read. A pin marks one you pinned. A dot before a colleague's name means they are online now |
| **Missed voice call** | The last thing in that conversation was a call you did not answer. A call you made reads **Outgoing voice call** with its length, such as 4 min, or **Voice call, no answer** |

On a phone, the list fills the screen; pressing a conversation opens it, and **Back to chats** returns.

[Watch: a tour of Chat](video:sc1-chat-and-calls@00:29)

### Keep Chat and Mail Open While You Work {#sc-drawer}

You can keep your conversations and your mail beside any screen, without leaving what you are doing.

1. Press **Messages** in the shortcuts on the left. **Chat and Mail** opens on the right, over the screen
   you are on. ![Chat and Mail beside another screen](shot:sc-drawer)
2. Press **Chat** or **Mail** at the top to switch. Each works as it does on its own page, one pane at a
   time: press a conversation to open it, and the back arrow to return to the list.
3. Click anywhere on the screen beside it and it shrinks to a small bar at the bottom. The same click also
   does what you clicked, so there is nothing to press twice. **Minimise** and the Esc key do it too. The bar
   shows how many chats and emails you have not read. Press **Enlarge** to bring it back as you left it.
4. To read a conversation while you fill in a screen beside it, press the pin, **Keep Open**. It then stays
   open when you click elsewhere, until you press the pin again.
5. Press **Close** to put it away. Press **Messages** again to open it.

What you were typing is kept. While you record a voice note, have a file waiting to be sent or are writing
an email, a click elsewhere leaves it open.

It stays as you left it when you move to another screen. A link in a message, such as a record or a call,
opens on the screen itself and the drawer shrinks to its bar, unless it is pinned. **Open Full Page** opens the full Chat or
Mail page. On a phone it fills the screen. During a call you have minimised, the call keeps its own button,
and the drawer's bar leaves room for it.

The address of a Praxis page, copied from your browser and sent in a message, reads as the name of the page,
and opens the same way. Somebody whose role does not open that page reads its name only.

### Read and Answer a Conversation {#sc-chat-read}

1. Open [Smart Comms · Chat](/comms) and press a conversation. Its messages open beside the list, and
   they are marked read for you. ![A group conversation](shot:sc-chat-thread)
2. Type in **Write a message**, then press **Send** or the Enter key. Shift and Enter together start a new line.
3. To answer one message in particular, point at it (on a phone, tap it) and press **Reply to this message**. Your answer
   shows the message it replies to above it, as in the picture. Press that quote to go to the message
   it answers: the conversation scrolls to it and rings it for a moment, even if it is far back.
4. To react, point at a message (on a phone, tap it) and press one of the six faces. Press it again to take it back.

| In a message | What it means |
|---|---|
| The time, such as `09:41` | When it was sent. Days are separated by **Today**, **Yesterday** or the date, such as `29 Nov 2026` |
| One tick | Sent |
| Two ticks | Delivered to everyone in the conversation |
| Two coloured ticks, **Read** | Everyone has read it |
| **(edited)** | It was changed after it was sent |
| **This message was deleted** | Its writer deleted it for everyone |
| **Not sent** with **Retry** and **Delete** | It did not go. If a reason is written beside it, put that right first. Press **Retry** to send it again, or **Delete** to drop it |

When new messages arrive while you are reading older ones, a button says **1 new message, jump to the
latest**; press it to go to the bottom.

[Watch: answering a conversation](video:sc1-chat-and-calls@01:04)

### Correct a Message Before It Is Sent {#sc-chat-clean-up needs="MOD-64T create"}

Praxis AI can correct your message and send it in one press, in French or in English. Write in your own
language or in one you are still learning, and do not mind the accents or the spelling:

- *je vous envoi le document demain apres midi* leaves as *Je vous envoie le document demain après-midi.*
- *I am agree with you, I have send the facture yesterday* leaves as *I agree with you. I sent the invoice
  yesterday.*

1. Write your message to the end. A pencil with a tick appears at the end of the box.
2. Press **Clean Up and Send**. A question asks **Finished writing?**
   ![The question, above the box](shot:sc-chat-clean-up)
3. Press **Clean Up and Send** again. The message is corrected and sent. To go on writing, press
   **Keep Typing**.

It puts back accents and capitals, corrects spelling, grammar and punctuation, writes shorthand such as
*stp* or *pls* in full, and makes a clumsy sentence sound natural, in the language you wrote in. A word
borrowed from the other language is put in the language of your message; a message half in French and half
in English keeps both. Numbers, names, references and links stay as you typed them: if Praxis AI changes
one, Praxis puts yours back before the message leaves.

Sometimes Praxis cannot be sure, for example when an amount is missing from the correction. The corrected
message then waits in the box and is not sent. A note under the box says what to look at, such as
*Check the number: 15000*. Put it right and press **Send**, or press **Put Back My Words** to have your
own message back.

Otherwise you do not see the corrected message before it leaves. If it is not what you meant, edit it.
When you edit a message, the button is **Clean Up and Save**. Each message can be corrected once: the
button goes away when you use it, and comes back with your next message. If your company does not use
Praxis AI, there is no button.

### Mention Someone in a Group {#sc-chat-mention needs="MOD-64T create"}

In a group, you can name a colleague so the message reaches them even in a busy conversation.

1. In **Write a message**, type `@`. A list of the group's members opens above the box, titled
   **Mention Someone**. ![The group's members, above the box](shot:sc-chat-mention)
2. Keep typing the start of a name to narrow the list, or move through it with the arrow keys.
3. Press **Enter** or **Tab**, or press the person, to write their name. It shows in the accent colour.
4. Choose **@all**, **Everyone in this conversation**, to name every member at once. Then send.

| What happens | For whom |
|---|---|
| A notification that names you and the group | The person you named |
| The same notification for **@all** | Every member of the group |
| **@** beside the conversation, read as **You were mentioned** | Anyone named in a message they have not read yet |
| A bubble with a coloured edge, and your own name filled in the accent colour | Anyone named, when they read the conversation |
| **1 mention of you, jump to it** | Anyone named whose mention is above what is on screen. Press it to go to the message |

Only members of the conversation can be named. Pressing a name in a message opens that colleague's
card. If you edit a message to add a name, only the person you added is told.

### Send a File, a Record or a Voice Note {#sc-chat-attach needs="MOD-64T create"}

1. In a conversation, press **Add to Message**.
2. Choose what to add:

   | Choice | What it does |
   |---|---|
   | **Attach File** | A document or a picture from your device. A picture shows a preview before you send |
   | **Attach Record** | A card for a record in Praxis, such as an invoice or an operations file. Type at least two characters of its number, its client or its name, then press it. **Kind of Record** searches one kind only, such as clients, payment requests or vehicles: it lists the kinds your role can open. The card shows the record as it is now, with its status, and opens it for anyone allowed to see it |
   | **Insert Emoji** | An emoji in your text |

3. Add words if you want, and send.
4. For a voice note, leave the message box empty and press **Record a voice note**. Speak, then press **Stop and
   send**: it leaves at once. **Cancel** drops it. A note lasts up to two minutes, then it is sent by itself.
   **Transcribe** under it writes out its words.

Everyone in the conversation can open and download its files. Someone who leaves the conversation
can no longer open them.

[Watch: a file, a record or a voice note](video:sc1-chat-and-calls@01:59)

### Act on a Message {#sc-chat-message}

Point at a message (on a phone, tap it) and press **Message actions**, the three dots. The arrow beside them answers the
message ([Read and Answer a Conversation](#sc-chat-read)).

| Action | What it does |
|---|---|
| **Forward** | Sends it to other conversations. Choose one or more and press **Forward** |
| **Star** / **Remove Star** | Puts a star on the message that only you see |
| **Message Info** | On a message you sent: who it was **Delivered To** and **Read By**, and who is still **Waiting** |
| {needs="MOD-64T edit"} **Edit** | Changes your own message. It then shows **(edited)** |
| {needs="MOD-64T edit"} **Delete** | Deletes your own message for everyone, and its words in the alerts it sent, after you confirm with **Delete Message** |
| {needs="MOD-64T approve"} **Message History** | On an edited or deleted message: what it said before, and when it changed. Each look is written to the audit log |

Under a picture, **Save to Vault** keeps it in the Document Vault, and then reads **Saved to the Vault**. You see it if
your role can edit in Chat. Documents sent in Chat are kept there already.

Praxis keeps a locked history of every conversation: each message as it was sent, each edit and each
deletion. Nobody can change it, and it is what makes a printed conversation proof
([Print and Authenticate a Conversation](#sc-chat-certify)).

[Watch: replying to one message and reacting](video:sc1-chat-and-calls@01:32)

### Tasks That Arrive in Chat {#sc-chat-task}

When somebody gives you a task, it reaches you at once as a direct message from them, with the task under
it. The message says **Automatic message**, because Praxis writes it in that person's name.

![A task given in Chat](shot:sc-chat-task)

The card is live: it always shows the task as it is now, with its priority, its status, its due date when
it has one, and who has it. Press **Open Task** to open it in [My Workspace · Tasks](/workspace/tasks).

| You get a message when | From |
|---|---|
| A task is given to you | The person who gave it |
| The due date or the priority of your task changes | The person who changed it |
| Your task is given to somebody else. The message says to whom | The person who moved it |
| Your task passes its due date, once | The person who gave it |
| A task you gave is done, with what was done | The person who finished it |
| A task Praxis added is sent to your team, and once more if nobody has taken it by its due time | The head of your company, or whoever is chosen in **Task Settings** |

Everyone reads these messages in the language they use Praxis in. Answer one like any other message: your
answer goes to the person.

### Take a Task From the Card {#sc-chat-take needs="MOD-00A edit"}

A new request from your website, a message, a payment to check: Praxis sends these to everyone who may do the
work. The card says what the person wants and who to call, and how many people received it.

![A task sent to your team in Chat](shot:sc-chat-team-task)

Press **Take It** and the task is yours. Everybody's card then shows your name, and nobody else can take it
([Take a Task Sent to Your Team](#ws-task-take)).

### Print and Authenticate a Conversation {#sc-chat-certify}

You can print part of a conversation as a PDF on your company's letterhead, to use as evidence. The
system certifies it, not a person: it compares every message with its locked history before it prints.
Only people in the conversation can do this.

1. Open the conversation, press **Conversation Options** at the top, then **Print and Authenticate**.
   ![Print and Authenticate](shot:sc-chat-certify)
2. Under **Start Date and Time**, enter when it begins. The messages of that day appear below: press the
   first one to print.
3. Under **End Date and Time**, do the same for the last one.
4. Read **What Will Be Printed**. Every message between the two is in it, and none can be left out.
5. Choose the **Language of the PDF**, and the **Letterhead** if your company has several. The language is
   not asked when your business papers are in one language only.
6. Press **Print and Authenticate**. The PDF downloads, and a copy is kept in the Document Vault.

| In the PDF | What it holds |
|---|---|
| Each message | Its number, who wrote it, when, and when it was delivered and read |
| An edited or deleted message | A mark with the time. A deleted message keeps its number, without its words |
| A message Praxis wrote | A mark saying the system wrote it in that person's name ([Tasks That Arrive in Chat](#sc-chat-task)) |
| Photos | The photos themselves |
| Voice notes | Their words, written out automatically, and their length |
| Files | Their names and their fingerprints, not their contents |
| Calls | Who called whom, when and for how long |
| The QR code | Opens a public page that says whether the certificate is genuine |

Anyone who receives the PDF can scan its QR code. The page shows who took part, the dates and the number
of messages, never the messages themselves. They can also add the PDF there to see whether it has changed.

**Your Certificates**, at the bottom, keeps the ones you printed from this conversation, and **Download**
gives you the same PDF again. Only you can download them. Nobody in the conversation is told.

> **Important:** The locked history began the day Praxis received this feature. An older message is
> certified as it stood that day, and the PDF says so.

### Start a Conversation {#sc-chat-new needs="MOD-64T create"}

1. Open [Smart Comms · Chat](/comms) and press **New** (on a phone, the +).
2. Search for a colleague by name or job title and press them.
3. For a direct conversation, press **Start Chat**. If you already have one with that person, it opens.
4. For a group, add more people, type a **Group Name** such as Ops: Douala corridor, and press
   **Start Group**. You are its creator.

[Watch: starting a conversation](video:sc1-chat-and-calls@02:28)

### Learn About a Colleague {#sc-chat-person}

1. Press a colleague's picture: beside their conversation in **Chats**, at the top of your conversation
   with them, or in a group's list of people. In a group, you can also press the name above their
   message.
2. Their card opens with their picture, their job, and whether they are online now. Press the picture to
   see it full size.
   ![A colleague's card](shot:sc-chat-person)
3. To write to them, press **Message**. Your conversation with them opens.

| On the card | What it shows |
|---|---|
| On leave until 20/12/2026 | They are away on approved leave or a mission, and when they are back. The kind of leave is never shown |
| **Work** | Their department, branch, **Line Manager**, workplace, **Local Time**, **Working Hours** and when they **Joined** |
| **Contact** | Their work email and phones. Press one to write or call |
| **Shared With You** | The groups you are both in, and the photos and files you have sent each other. Press one to open it |

Press the manager's name to see the manager's card; **Back** returns to the first one. Everyone sees the
same card: only work details are on it.

Press a photo under **Shared With You** to see it full size, and **Show in Chat** to go to the message
that carried it: the conversation opens, scrolls to it and rings it for a moment. The count beside the
photos, such as 18 photos, 3 files, opens every photo and file you have shared; press **Files** for the
files, and **Show in Chat** beside one to go to its message. A notification that a colleague named you
opens the same way, on the message itself.

### See and Manage a Group {#sc-chat-group}

1. In a group, press its name or picture at the top of the conversation, or press **Conversation
   Options** and **Group Info**. ![A group's Group Info](shot:sc-chat-group-info)
2. **Group Info** shows the group's photo, its name, how many members it has, its description, who
   created it and when, and the photos and files shared in it. Press the group's photo to see it full size.
3. Press a member to **Message** or **Call** them, or **View Profile** to see their card. With more than
   six members, **Search Members** finds one by name.
4. Press **Leave Group** at the bottom to leave it, after you confirm. The group stops appearing in
   your chats.

The group's creator is its **Owner** and can make members admins. The owner and the admins manage the
group; everyone else reads and writes in it.

| Choice | Who has it | What it does |
|---|---|---|
| **Add Photo** / **Change Photo** / **Remove Photo** | Owner and admins | Sets the picture everyone sees beside the group |
| The group's name | Owner and admins | Press it to give the group a new **Group Name** |
| **Add Group Description** | Owner and admins | A few lines on what the group is for. Press **Save** |
| **Add People** | Owner and admins | Adds colleagues. They see the conversation and its earlier messages |
| **Remove from Group** | Owner and admins | Takes someone out, after you confirm. They no longer see the conversation or its files. Only the owner can remove an admin |
| **Make Group Admin** / **Dismiss as Admin** | The owner | Lets a member manage the group, or stops it |

Every change shows in the conversation as a grey line everyone sees, such as "Brice added Nadège"
or "Nadège changed the group photo". When the owner leaves, the longest serving admin becomes the
owner, or the longest serving member if there is no admin.

**Conversation Options** also has **Pin** and **Unpin**, which keep the conversation at the top of your
list, for you only. A group cannot be muted: everyone is told of every message, so nothing that
matters is missed. In a direct conversation, press the colleague's name at the top, or **Contact
Info**, to see their card. A direct conversation cannot be left.

#### A Question From an Auditor

An auditor your company has invited can ask you a question by name. It arrives as a conversation
called "(Auditor)" followed by their name, and only you see it. Answer it like any conversation: you
can write, send a file and record a voice note. Records, calls and locations cannot be sent to an
auditor, and the conversation cannot be left. Your CEO and the people who manage **Portal Access**
can read every auditor conversation from the auditor's line there, with **Read Conversations**.
When the auditor's access ends, the conversation stays in your list, read only.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No conversations yet | You have not chatted with anyone. | Press **New**. |
| No conversations match. | Nothing matches your search. | Change or clear the search. |
| No messages yet: say hello. | The conversation is new. | Write the first message. |
| You can read this conversation but not write in it. | Your role lets you read Chat but not send. | Ask your administrator if you need to write. |
| Couldn't send that message. Your draft is still here. | The message did not reach Praxis. | Check your connection and send again. |
| Couldn't save your edit. Your words are still here. | Your change did not reach Praxis. | Try again. |
| Corrected, but not sent yet. | Your corrected message is in the box. Praxis wants you to look at something in it first, and the note says what. | Put it right and press **Send**, or press **Put Back My Words**. |
| Your message was corrected but not sent. Go back to the conversation to check it. | You opened another screen while the message was being corrected, and there is something in it to look at. | Open the conversation: the message is in the box, with the note. |
| The clean-up did not work. | Praxis AI did not answer, or did not give back your message. Nothing was sent. | Send your message as it is, or press **Clean Up and Send** again. |
| This month's AI budget is used up. | Your company has spent what it set aside for Praxis AI this month. Nothing was sent. | Send your message as it is. |
| Microphone access was refused. Allow it in your browser settings, or type instead. | Your browser does not let Praxis use the microphone. | Allow it for this site in your browser's settings. |
| That was too short to send. Hold on a moment longer. | Nothing was sent. | Record it again and speak a little longer. |
| Couldn't delete that message. | The deletion did not go through. | Try again. |
| That file type isn't accepted here: choose a file instead. | What you pasted or dropped is not a file Chat takes. | Use **Attach File**. |
| You left the group. | You are out of the group. | Nothing. Ask its owner or an admin to add you back if you need it. |
| You are not in this conversation. | You were removed from it, or you left it. | Ask the group's owner or an admin to add you. |
| Only the group's admins can change it. | You are a member, not an admin. | Ask the owner or an admin. |
| That message could not be opened. It may have been deleted. | The message a quote, a photo or a notification points to is no longer there. | Nothing. |
| This auditor's access has ended. The conversation is kept, read only. | The auditor can no longer sign in. | Nothing. What was said stays on record. |
| No messages on this day | Nobody wrote on the date you entered to print. | Press the button that goes to the nearest day with messages. |
| The last message was sent before the first one | The two messages to print are the wrong way round. | Pick a later last message, or an earlier first one. |
| This period cannot be certified | A message no longer matches its locked history: it was changed outside Praxis. | Tell your administrator, and choose a period without it. |
| This period is too long | It holds more than one certificate can. The message says the limit. | Choose a shorter period and print the rest after. |


[Watch: the group's menu](video:sc1-chat-and-calls@02:12)

## Calls {#sc-calls screen=/comms/calls}

You can call a colleague over the internet from your direct conversation with them. Your company can have
calls recorded, so that a summary is written for you: the person who calls decides, and both of you always
read whether the call is recorded. **Calls** lists every call you made or received.

### Call a Colleague {#sc-calls-start needs="MOD-64V create"}

1. Open your direct conversation with them in [Smart Comms · Chat](/comms).
2. Press **Start a voice call** at the top. Their device rings; yours shows **Calling…** and you hear a
   soft ringing tone until they answer, decline or do not answer.
   ![A direct conversation with a call and its summary](shot:sc-chat-call)
3. While it rings, **Record This Call** is ticked when your company records calls. Untick it if this call
   must not be recorded. You can still turn it on during the call, with the same words, but never off.
4. Talk, with the buttons below.
5. Press **End Call** to hang up. The call appears in the conversation, such as **Outgoing voice call**
   with its length.

| On the call screen | What it does |
|---|---|
| **Mute** / **Unmute** | Stops your microphone, or opens it again. The other person reads that it is muted |
| **Noise Filter** | Quietens a noisy place, such as a yard |
| **Sound** | On a phone, sends the sound to the speaker, the earpiece or a headset. On a computer, chooses the loudspeaker. Shown only when there is a choice |
| **Minimise Call** | Puts the call away, so that you can use Praxis while you talk |
| **This call is recorded.** / **This call is not recorded.** | Always on screen, for both of you |

Your company chooses how the call screen looks: a line that joins the two of you, or a large photo of the
other person. The buttons are the same.

A minimised call is one round button. Press it for **Mute**, **Open the Call** and **End Call**, and
**Make Smaller** to go back to the button. On a computer you can drag it where it does not hide anything.
On a phone held still, the call screen goes dark so that your cheek presses nothing: slide to show the
buttons again.

A call ends by itself at 30 minutes; **1 minute left** shows before that. When the connection drops, the
call says **Reconnecting…** and comes back by itself if it can. It also goes on when you
refresh the page.

[Watch: calling a colleague](video:sc1-chat-and-calls@02:58)

### Answer a Call {#sc-calls-answer}

The ring shows who calls and whether the call will be recorded. Press **Answer** or **Decline**. When their
conversation is open, the same two buttons are at the top of it. If your browser blocked the sound, press
**Tap to Enable Ring Sound**. **Call Settings** on the Calls page lets your device ring even when Praxis is
not open on screen.

| When | What you see and do |
|---|---|
| You missed a call | **Call Back** beside the call, in the conversation and in [Smart Comms · Calls](/comms/calls). It is also there when the connection was lost |
| A second colleague calls while you are on a call | Press **Hold and Answer** to answer. The first person waits, with soft music. Press **Switch Calls** to go back to them |
| Your phone gives the microphone to another call | You are on hold, and the other person reads that you are busy. Press **Turn the Microphone On** if it does not come back by itself |
| You are on a call on another device, or in another tab | A line says so, with **Continue Here** and **End Call** |

Nothing is heard or recorded while a call is on hold. It ends after 5 minutes on hold.

### Group Calls and Shared Screens {#sc-calls-group}

These two are off until Praxis support switches them on for your company. Until then, no phone shows at the
top of a group, and a call has neither **Add Someone** nor **Share Screen**.

When they are on, a call holds up to eight people:

1. Open the group in [Smart Comms · Chat](/comms) and press **Start a group call** at the top.
2. In **Start a Group Call**, tick who should ring. The other members are not rung, but they can join.
3. Leave **Record This Call** ticked or not, and press **Start Call**.

To join a call that is already going on, press **Join** beside the group in **Chats**, or in the
conversation. To bring a colleague into a call of two, press **Add Someone**: it goes on as a group call.
Press **Leave** to go; the others keep talking.

Whoever starts the call is its **Host**. **Host Options** has **Mute Everyone**, **Lock Microphones**,
**Stop the Shared Screen** and **End for Everyone**. The three dots of a person have **Mute**, **Make Host** and
**Remove from Call**.

On a computer, **Share Screen** shows the others one of these:

| Choice | What the others see |
|---|---|
| **This Praxis Page** | The Praxis page you are on, as you work in it. The call and the messages you receive are never shown |
| **Another Window** | Everything in the window you choose |

Some browsers can only show a window: **Share Screen** then asks you which one. A line says what you are
sharing, with **Stop Sharing**. What is shown is never recorded.

### Review and Send a Call Summary {#sc-calls-summary}

After a recorded call, Praxis writes a summary: what was said, the key points and the follow-ups. When
the whole call was transcribed, the summary goes into the conversation by itself, for you both. It is
marked **Automatic message**, and the caller is told that it is there.

A summary waits for the caller when some minutes could not be transcribed, or when your company chose to
have every summary checked first. It shows as a card above the message box, **Call Summary: Review &
Send**:

| Button | What it does |
|---|---|
| **Review & Send** | Opens the summary, to check and send as below |
| **Later** | Puts the card away. The summary waits for you in [Smart Comms · Calls](/comms/calls), marked **Summary to Review** |
| **Discard** | Drops the summary, after you confirm with **Discard Summary** |

To check a summary and send it:

1. In the conversation, press **Review & Send** on **Call Summary: Review & Send**. Or open the call in
   [Smart Comms · Calls](/comms/calls). ![A call's record, with its summary to review](shot:sc-call-record)
2. Read and correct the **Summary**.
3. To have it in the other language, press **English** or **French** beside **Rewrite in:**. Your own
   changes are replaced, after you confirm with **Rewrite It**.
4. Check the **Key Points**: short statements of what was decided or raised, written in the summary's
   language even when the call mixed languages. The exact words are in the transcript. Remove one you do
   not want.
5. Check the **Follow-Ups**: each promise made on the call, who does it (**You** or **Them**) and a due
   date, typed as `dd/mm/yyyy`.
6. Press **Send to Conversation**. The summary is posted in the conversation for you both, with when the
   call started and how long it lasted, such as `16/12/2026, 23:11 · 17 min 33 s`.
   **Discard** drops it instead, after you confirm with **Discard Summary**.

**Show Transcript** shows every word of the call, with who said it. When the certified transcript arrives
after you sent a summary, **Post Updated Summary** sends a new one.

[Watch: reviewing and sending a call summary](video:sc1-chat-and-calls@03:13)

### The Calls List {#sc-calls-list}

![Your calls](shot:sc-calls)

| Column | What it shows |
|---|---|
| **With** | The colleague, or the group, marked **Group**. Press the line to open the call's record |
| **When** | The day and time, such as `01 Dec 2026, 09:12` |
| **Duration** | How long it lasted, such as `4 min 12 s`. Empty for a call nobody answered |
| **Outcome** | **Ended**, **Missed**, **No answer**, **Declined**, **Cancelled**, **Busy**, **Connection lost**, **Connection failed**, **Could not connect**, **Ended at the time limit**, **Ended on hold** or **Became a group call** |
| **Summary** | **Summary to Review** (yours to send), **Summary Sent**, **Update Available**, **Transcribing…**, **Not Recorded** or **Transcript Failed**. For a group call, **Summary Ready** when you can read it, and **Transcript Incomplete** when part of it is missing |

In a call of two, **Summary to Review**, **Summary Sent** and **Update Available** show only to the person who called.
If you were called, open the call to read where its summary is.

**Call Back**, at the end of the line of a missed call, calls that colleague. **Call Settings** opens your
call settings ([Calls](#set-calls)), such as ringing on this device.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No calls yet | You have not made or received a call. | Start one from a direct conversation. |
| No answer | Nobody answered within a minute. | Try later, or write to them. |
| Call declined | They declined the call. | Write to them. |
| On another call. Waiting for an answer… | They are talking to someone else, and they see that you are calling. | Wait: they can answer you. If they do not, try later. |
| That person is on another call | Their line is busy. | Try again later. They read that you called. |
| That person is not taking calls right now. Send them a message instead. | They turned on **Do not disturb**. | Write to them. |
| You are already on a call | You have a call on, perhaps on another device. | End it first. |
| Could not connect the call | The call could not be set up. | Check your connection and try again. |
| Call ended: the connection was lost | The internet connection dropped. | Press **Call Back** in the conversation. |
| Call ended after 5 minutes on hold | One of you was on another call for too long. | Call again. |
| Microphone blocked. Allow it for this site to make and take calls | Your browser does not let Praxis use the microphone. | Allow the microphone in your browser's settings for the site. |
| No microphone found on this device | Praxis found no microphone. | Plug one in, or use your phone. |
| Answered on another device | You answered on another phone or computer. | Nothing. |
| This call was not recorded, so there is no summary. | The caller chose not to record it, or your company does not record calls. | Nothing. |
| The transcript could not be produced, so there is no summary. | The recording could not be turned into words. | Nothing: the call itself is listed. |
| The caller reviews and sends the summary; it appears in your conversation when they do. | The person who called has not sent it yet. | Wait, or ask them. |
| Tap to Hear | Your phone blocked the sound of the call. | Press it. |
| Keep the screen on during this call. When it goes dark, this phone stops the microphone. | Your phone cannot keep the microphone on with the screen off. | Keep the screen on while you talk. |
| Summary sent to the conversation | Your summary is posted. | Nothing. |
| Put away. The summary is waiting for you in Calls. | You pressed **Later**. | Open the call in **Calls** when you are ready. |
| Could not send the summary. Try again. | The summary did not reach Praxis. | Press **Send to Conversation** again. |


[Watch: the Calls list and a call's record](video:sc1-chat-and-calls@03:56)

## Mail {#sc-mail screen=/comms/mail}

Mail is your work email inside Praxis: your own mailbox and the team mailboxes you were given, with each
message tied to the client or operations file it is about. It shows the mailboxes connected in
[Email Setup](#sc-setup). The first time, the page says that no mailbox is connected: press **Set Up My Mailbox**, then
[connect yours](#sc-setup-mine).

![Mail](shot:sc-mail)

| Part | What it does |
|---|---|
| **Compose** | Writes a new email ([Write an Email](#sc-mail-compose)) |
| **Search mail** | Finds mail by words, a sender or a subject, such as `from:maersk has:attachment demurrage`. A client's name, a request, quotation or file number, or a container number finds the mail about it too |
| **All Unread** | Shown when you have two mailboxes or more: every email from people you have not read yet, whichever of your addresses it was sent to ([Read Everything That Is New](#sc-mail-all-unread)) |
| Your mailboxes | Each address you can open, with how many emails from people are unread in it. Press an address to open or fold its folders: Praxis remembers it for you. With one mailbox you see its folders directly. On a phone, choose the mailbox in **Mailbox** |
| The folders | **Inbox**, **Notices**, **Drafts**, **Outbox**, **Sent**, **Archive**, **Spam** and **Trash**, as your mail server has them, with a count of unread mail. Beside **Drafts** and **Outbox**, the number is how many there are. **Outbox** holds what is on its way out, and what could not leave, with the reason. An email whose attached file cannot be found stays there and is not sent without it |
| **Notices** | Automatic mail, such as arrival notices and system messages, kept out of your **Inbox** |
| **Filter** | Shows **All Mail**, or only **Unread**, **Flagged**, **Mentioned** (somebody wrote your name with an @, in the email or in a note) or **With Attachments** |
| **Arrange By**, under the button that reads *By Date* | Puts the whole folder in order by **Date**, **From**, **To**, **Subject** or **Attachments**. Each folder keeps the order you gave it. Arranged by a name or a subject, press a letter to go to it |
| **Select all conversations** | Ticks every conversation on the page, to act on them together |
| A conversation | Who wrote last (**You** when it was you), how long ago, the subject, its first words, and a flag. Someone whose mail carries no name is shown by the name Praxis has for their address, such as a client contact, or else by the whole address. **Unknown sender** means the mail server did not say who sent it. Point at the name to see everyone in it. Bold is unread |

[Watch: choosing a mailbox and its folders](video:sc2-mail-and-setup@00:27)

### Read Everything That Is New {#sc-mail-all-unread}

For somebody with two mailboxes or more.

1. Open [Smart Comms · Mail](/comms/mail) and press **All Unread**, at the top of the left column. On a
   phone, it is the first choice in **Mailbox**. ![All Unread](shot:sc-mail-all-unread)
2. Each email says under it which of your addresses received it, after **To**. Press one to read it.
3. Press **Reply** to answer. The answer leaves from the address that received the email.

An email you opened stays in the list, no longer in bold, until you press **All Unread** again. The number
beside **All Unread** is what you have left to read. Automatic mail is not in it: that is in **Notices**,
under each address.

### Read a Conversation {#sc-mail-read}

1. Open [Smart Comms · Mail](/comms/mail) and press a conversation. Its messages open beside the list.
   ![A conversation in Mail](shot:sc-mail-thread)
2. Look at the shield beside the sender: the table below says what it means. Pictures from someone new are held back,
   because loading them tells the sender you opened the email. Press **Show Images** to see them.
3. The newest email is on top and open. Older ones are folded underneath, one line each: press one to
   open it.
4. Under the sender, **To** and **Cc** say who else received it. On an email you sent, **Bcc** shows too.
5. A reply whose subject was changed is a new conversation, as in Outlook. Mail about a new subject
   written inside an old exchange gets its own place in the list, and so do the answers to it.

| The shield | What it means |
|---|---|
| **Verified Sender** | The address is on a domain your company confirmed |
| **Not Verified** | Your company has not confirmed the domain of this address. That is usual, and does not mean that something is wrong |
| **Check This Sender** | Something is not right: the email talks about bank details, or it uses a name you know from an address your company has not confirmed. Phone the person before you pay or change anything |
| **Likely Impersonation** | The address imitates one you know. Do not pay, and do not change bank details, before you have phoned the person |

To stop being asked about a sender's pictures, press the button that starts with *Always Show From*. **Trusted Senders**
in [Email Setup](#sc-setup-mine) lists the ones you allowed, with **Remove**.

| Button | What it does |
|---|---|
| {needs="MOD-72 create"} **Reply** | Answers the sender. For an **Unknown sender**, you type who it goes to. **More reply options** has **Reply All** and **Forward** |
| {needs="MOD-72 edit"} **Archive** | Moves it out of the **Inbox** into **Archive** |
| **Mark Unread** / **Mark Read** | Marks it for you, without changing it for your colleagues |
| **Conversation actions** | **Move to** a folder, **Move to Notices** or **Not a notice: move to Inbox**, **Link to a File or Client**, **Change the Linked Record**, **Turn Into a Record** (such as a task) while it is linked to nothing, and **Make a Certified Copy** ([a PDF that can be checked](#sc-mail-certified)) |
| {needs="MOD-72 delete"} **Delete for ever** | In **Spam** and **Trash** only, under **Conversation actions**: deletes the conversation for good |
| **Message actions** | On one message: **Make a Certified Copy**, **Message Source** and **Download Original** |

When your administrator has turned on Mail's AI, a long conversation opens on its **Summary** and its
**Next Step**, in the language you use Praxis in. **Summarise** asks for one, and says so when the
conversation is too short to need it. Your company can choose to have a summary only when somebody presses
**Summarise** ([AI Features](#ctl-ai-features)).

An email from a client, a lead or about an operations file attaches itself to that record when Praxis is
certain whose it is. When several are possible, it does not choose: press **Conversation actions**, then
**Link to a File or Client**. It suggests records: press **Link It** on the right one or **Not a Match** on a wrong one,
or search for it yourself.

#### When Nobody Answers

After 48 hours without an answer, Praxis reminds the person who should act, in office hours:

- the client has not answered you: the reminder opens your email with a follow-up ready to check and send;
- you have not answered the client: the reminder opens their email.

Answering stops the reminder. Nothing is ever sent without you.

[Watch: reading and answering an email](video:sc2-mail-and-setup@00:39)

### Write an Email {#sc-mail-compose needs="MOD-72 create"}

1. Open [Smart Comms · Mail](/comms/mail) and press **Compose**, or **Reply** in a conversation.
2. Choose **From** when you can send from more than one mailbox, in a new email or in a reply. You can
   answer an email sent to one address from another: the conversation keeps a copy of your answer, so
   the colleagues who read it know it was answered. From a team mailbox, the signature shows the team
   and you: to leave your name out, press **Team** beside **Sign**. A draft you reopen keeps the address you had
   chosen, and shows it.
3. Fill in **To**, the subject and your message. Your signature is added for you. In a reply, keep
   the subject to stay in the conversation; a new subject starts a new one, for you and for the
   people you write to. To write in a conversation you already have with them, tick **Attach to an
   Existing Conversation** in a new email and choose it: the email leaves as a reply in it, to the same
   people and under the same subject.
4. To let the AI write it, press **Write With AI** and choose a **Tone**. Press **Write It for Me**, or **Rewrite in This
   Tone** when you have already typed something. In a reply, **Draft a Reply** writes the answer. To speak instead,
   press **Dictate**, say what you want, then press **Make It an Email**. Read it before you send. When Mail's AI is off,
   these buttons are not there.
5. Attach files if you need to.
6. Press **Send**. For a few seconds a bar counts down: press **Undo** in it and the email is back in your drafts. After
   that it leaves. If your company has switched this delay off, the email leaves at once.
7. To send it later instead, press **More send options**, then **Send Later**. Fill in **Send At** and press **Schedule**,
   or press **Their Morning (09:00)**. The **Send** button now reads **Schedule**: press it too. The email then waits in
   **Outbox**.

The window to send a document, a statement or a reminder by email, anywhere in Praxis, has the same
**From** and the same **Attach to an Existing Conversation**.

#### Finish a Draft

What you start and close is kept in **Drafts**. The drafts you wrote in Outlook or on your phone are there
too, and say where they were written. Press **Open** on your own draft, or **Continue** on one written
elsewhere, finish it and send it.

If a colleague opened or sent the same draft of a team mailbox, Praxis says who, and asks before you open
it: **Open Anyway** or **Leave It**. When the draft was saved again in Outlook after you opened it here,
press **Open Newer Version**. Once the email is sent, a draft written elsewhere moves to **Trash**, under
**Old Drafts**.

#### When an Email Did Not Leave

It stays in **Outbox**, marked **Did Not Send**, with the mail server's reason under it. Put it right and press
**Send Again**. An email marked **Waiting** has not left yet: **Cancel** stops it. **Going Out** and **Sending** are too late
to stop.

When *This send is blocked.* shows, you are sending an invoice, a statement or bank details to an address that Praxis
has a doubt about. Phone the person first. If the address is right, write why you are sending it anyway: your reason is kept.

When Praxis says that a colleague started replying to the same conversation, ask them before you send. You can still
send yours.

[Watch: writing a new email and searching](video:sc2-mail-and-setup@01:39)

### Make a Certified Copy {#sc-mail-certified needs="MOD-72 export"}

A certified copy is a PDF of one email, a few, or a whole conversation, that you can print or send as
proof. It carries your company's letterhead, your name and job title, the date and time, and a code on
every page. Anyone can enter that code on your company's public page and check that their file is the one
you issued. The page never shows the text of the emails.

1. Open [Smart Comms · Mail](/comms/mail) and press the conversation.
2. Press **Conversation actions**, then **Make a Certified Copy**. To take one email only, use
   **Message actions** on it.
3. Tick the emails to include. The copy always says how many were left out.
   ![Choosing the emails of a certified copy](shot:sc-mail-certified)
4. Choose the **Language of the Copy**. The emails stay in the language they were written in. It is not
   asked when your business papers are in one language only.
5. Press **Issue Copy**. Under **Copies Issued**, a bar says how many emails are checked, such as 4 of 10,
   then that the PDF is being made. You can close the window: the copy goes on, and is there when you
   come back.
6. Press **Download** to save or print it, or **Copy actions** and **Send by Email** to send it with the
   PDF attached.

| On the copy | What it says |
|---|---|
| Each email | Who wrote it, who received it, when, its subject and its whole text as it was sent. Pictures kept on another website are not loaded: the copy marks their place |
| Its files | Their names, sizes and fingerprints. The files themselves are not in the copy |
| The record in Praxis | Whether the email is still the one Praxis received or sent |
| The sender's own signature | Whether the sender's mail server signed it, and whether that signature still matches. Many companies do not sign their mail, and the copy then says so |
| Hidden copies | **Bcc** is never on the copy |

#### When Someone Checks a Copy

They scan the code on any page, or type it on your company's verification page. They see who issued the
copy and when, and for each email the sender, the recipients, the date, the subject and what was checked.
Then they add their PDF, and the page says one of these:

- it is the exact file that was issued;
- it was saved again, and its text and pages are the ones issued;
- it was changed, and which email or page is different.

The file they add is compared and thrown away. A paper copy cannot be checked this way: they compare it
with the details on the page, or ask you for the PDF.

#### Withdraw a Copy

1. Open **Make a Certified Copy** in the same conversation. Every copy made from it is under
   **Copies Issued**, whoever made it.
2. Press **Copy actions**, then **Withdraw**, and give the reason.

> **Important:** This cannot be undone. Anyone who checks its code reads that it was withdrawn, but not
> why: the reason stays with your company.

Every copy made, downloaded, checked or withdrawn is in the audit log.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| The page where anyone can check a document is switched off for your company, so nobody could check this copy. Ask Praxis support to switch it on. | A copy nobody can check proves nothing, so none is made. | Write to Praxis support. |
| One of these emails is a draft, or is no longer in this conversation. Reload the conversation and choose again. | The conversation changed while you were choosing. | Open the conversation again. |
| This copy could not be prepared. Try again in a few minutes. | Praxis could not make the PDF. | Press **Try Again** beside it: the same emails are taken again. |
| These emails are too long to print as one copy. Choose fewer of them and try again. | The PDF would be too large. | Make two copies. |

### Act on Several Conversations {#sc-mail-bulk needs="MOD-72 edit"}

1. Tick the conversations, or **Select all conversations**. On a phone, press and hold the first one.
2. Press **Mark Read**, **Mark Unread**, **Archive**, **Move to Spam** or **Move to Trash**. In **Spam**, **Trash** and
   **Archive**, **Move to Inbox** brings them back.
3. {needs="MOD-72 delete"} In **Spam** or **Trash**, **Empty Spam** and **Empty Trash** delete everything in that folder for ever.
   The confirmation says what will be deleted before anything is.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No mailbox is connected to your account yet. | You have no mailbox here, of your own or a team's. | Press **Set Up My Mailbox**. |
| Choose a conversation to read it. | No conversation is open. | Press one in the list. |
| Nothing here | The folder or filter is empty. | Choose another folder, or clear the filter. |
| No folders yet. They appear after the mailbox's first sync. | The mailbox was just connected. | Wait a minute. |
| Some folders did not sync | Praxis could not read some of your mail server's folders. | Open [Email Setup](#sc-setup-mine) and press **Sync Now**. |
| Images are held back: this sender could not be verified. | The address could not be checked. | Press **Show Images** only if you trust the sender. |
| 1 conversation could not be updated: | One of the ticked conversations did not change. | Try again for that one. |
| The mail server no longer has the original of this message. | It was deleted on the server. | Nothing: the copy in Praxis stays readable. |


[Watch: archiving and moving a conversation](video:sc2-mail-and-setup@01:11)

## Client Inbox {#sc-client-inbox screen=/comms/clients}

The Client Inbox is where your clients' messages from their portal arrive, and where you answer them.
Each client has a general conversation and one per operations file they wrote about.

![The Client Inbox](shot:sc-client-inbox)

| Part | What it shows |
|---|---|
| **Show** | **Waiting**: clients who spoke last and are waiting for an answer. **Mine**: the clients you look after and the files you own. **All**: every client conversation. Each shows a count |
| A client | The client's name, how long ago, who wrote and their first words, and a count of messages you have not read |

A client stays under **Waiting** until someone answers it: opening the conversation is not enough.

[Watch: the Client Inbox and its tabs](video:sc2-mail-and-setup@01:47)

### Answer a Client {#sc-client-answer needs="MOD-64C edit"}

1. Open [Smart Comms · Client Inbox](/comms/clients) and press a client.
   ![A client's conversation](shot:sc-client-conversation)
2. Choose the conversation: **General**, or the file they wrote about, such as `SBX-2026-0001`.
3. Type in **Reply to the client…** and send. **Add to the Reply** adds a **Photo or Document**, a place
   (**Share a Location**), an emoji or one of your **Quick Replies**, and **Record a voice note** records one.
4. Your answer appears in their portal, and the client leaves **Waiting**.

**Conversation Info** shows the client's **Account Manager** and who is told about their messages. **Assign**, or
**Change**, sets the account manager, and **Add a Person** under **Also Notify** has someone else told too.

For a client who does not open the portal, press the envelope beside your message, **Send by Email** (on a phone, it is
under the three dots): it also reaches them by email. Under a client's photo or PDF, **File on a quote request** puts it
on one of their quote requests, if your role can edit those.

### Print and Authenticate a Client's Conversation {#sc-client-certify}

A conversation with a client can be printed as evidence too, on your company's letterhead and certified by
the system. Anyone who can open the Client Inbox can do it.

1. Open [Smart Comms · Client Inbox](/comms/clients), press the client, then **General** or the file.
2. Press **Print and Authenticate** at the top. ![A client's conversation, ready to print](shot:sc-client-certify)
3. Under **Start Date and Time**, enter when it begins and press the first message to print. Under **End
   Date and Time**, do the same for the last one.
4. Read **What Will Be Printed**, then choose the **Language of the PDF**.
5. Press **Print and Authenticate**. The PDF downloads, and a copy is kept in the Document Vault.

The PDF holds every message between the two, with its photos and its voice notes written out, and a QR code
that proves it is genuine. The client is not told. **Your Certificates** keeps the ones you printed.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Nothing waiting: every client has an answer | No client is waiting. | Nothing, or press **All**. |
| No conversations | No client has written yet. | Nothing. |
| No account manager | Nobody is named for this client, so the whole client inbox team is told about their messages. | Press **Conversation Info**, then **Assign**, and choose a colleague. |
| Showing the most recent conversations. Older ones are on each client's Messages tab. | The list shows recent conversations only. | Open the client's record for older ones. |


[Watch: answering a client](video:sc2-mail-and-setup@02:04)

## Email Setup {#sc-setup screen=/comms/setup}

Email Setup connects your mailbox, shows the team mailboxes you can work, and builds your email
signature. An administrator also manages the company's mailboxes here. If your role has no Mail, Email
Setup shows only **My Signature**.

[Watch: connecting your mailbox](video:sc2-mail-and-setup@02:46)

### Connect Your Mailbox {#sc-setup-mine needs="MOD-72 create"}

![My Mailbox](shot:sc-setup)

1. Open [Smart Comms · Email Setup](/comms/setup) and press **Connect My Mailbox**.
2. Choose where your company's email is: **Sign In with Microsoft** (Microsoft 365 or Outlook), **Sign In
   with Zoho** (Zoho Mail), or **Use Your Own Mail Server** (cPanel, a host or an SMTP relay). A route
   your company has not switched on says so and cannot be pressed.
3. With Microsoft, you sign in on its own page: no password is typed in Praxis. **Sign In with Google** shows when your
   company has it, and works the same way. With Zoho, type your **Email Address** and your **Password**, then press
   **Connect and Test**: the server settings are filled in for you. If Zoho asks you for a code when you sign in, type
   an app password made in Zoho Accounts instead of your own.
4. With your own mail server, type **Your Work Email Address**, then say how it is hosted: **My company
   uses cPanel**, **Work it out for me**, or **I will type the settings**.
5. Check the **Incoming Server (IMAP)** and **Outgoing Server (SMTP)**, type your **Password** and press
   **Connect and Test**. Your mail starts appearing in Mail within a minute or two.

When a mail server refuses to connect and says why, the window says that one reason and where to fix
it. Zoho refuses until IMAP is switched on for your address, and refuses a new or reset account until
you have signed in to Zoho Mail in a browser once and set your own **Password**.

Beside each mailbox you connected are **Test** and **Sync Now**. **Mailbox actions** has **Edit Settings** (not for
Microsoft or Google), **Make Default** (the one mail is sent from) when you have several, and **Disconnect**. **Add
Mailbox** connects another address: tick **Make this my default** if mail should leave from it. **Shared Mailboxes You Can Work** lists the
team mailboxes you were given, with what you may do in each: **Read only**, **Can send** or
**Manager**. To change who works a team mailbox, ask an administrator.

**Sync Now** collects one mailbox at a time, for every organisation, so a mailbox may wait its turn. While
it waits the button reads **Waiting…**, and while it is read **Syncing…**; you cannot press it again until
it is done. Then the line under it says how many new messages arrived, for example "Synced: 12 new". A
large mailbox is collected in batches: the rest keeps arriving by itself, every minute.

[Watch: the shared mailboxes you work](video:sc2-mail-and-setup@03:20)

### Manage the Company's Mailboxes {#sc-setup-company needs="MOD-72 approve"}

1. Open [Smart Comms · Email Setup](/comms/setup) and press **Company Mail**.
   ![Company Mail](shot:sc-setup-company)
2. **Not Set Up Yet** suggests the team addresses a logistics company usually runs, such as operations@
   and billing@. Press one, or **New Shared Mailbox**, then choose where its email is, as for
   [your own mailbox](#sc-setup-mine). With Microsoft, sign in as the team address, not as yourself. With your own mail
   server, fill in its **Display Name**, its **Department** and the server settings, then press **Create and Test**.
3. **Mailboxes** lists every mailbox with its **Status** (**Healthy**, **Needs a Look** or **Not
   Working**, with the reason) and how many **People** work it. **Mailbox actions** has **Test**, **Sync
   Now**, **Edit Settings**, **Limits**, **Hand Over** and **Retire**.
4. **Sending Addresses** says which address each part of Praxis sends from, such as **Documents** or
   **Operations**. Press **Change** to choose another.
5. **Undo Window** sets how many seconds everyone has to take back an email they sent, or **Off** for none. **System Email** is the mail server
   that sends the messages of Praxis itself: **Setup Guide** checks it in four steps and sends a test. **Signatures**
   holds the company's signature templates, if your role can open Settings.

[Watch: the company's mailboxes](video:sc2-mail-and-setup@03:32)

### Set Up Your Signature {#sc-setup-signature}

![My Signature](shot:sc-signature)

1. Open [Smart Comms · Email Setup](/comms/setup) and go to **My Signature**.
2. **Your Details** come from HR: your name and job title. The name is your **Signatory Name** when HR
   has filled one in, and your full name otherwise. A change there reaches your next email by itself.
3. Under **What You Can Set**, type your **Desk Phone**, **Mobile** and **WhatsApp**. Each is saved when you
   leave its box. The two phones go to your staff record. WhatsApp is only for your signature, and shows if your
   company's signature has a place for it.
4. **Some details are missing** lists what your signature lacks: each has a link when you can fill it in, or
   says who to ask.
5. **Live Preview** shows the signature in **English** or **French**. For a company registered in Germany,
   a small line under it gives the details German law asks for on every email: legal form, registered
   office, register court and number, and managing directors. Praxis adds it by itself, in the language of
   your email, even when your signature is switched off.
6. Mail sent from Praxis carries it already. To use it in Outlook or Gmail, press **Copy Signature** and
   paste it in their signature settings, or download a PNG picture of the card in one of three sizes.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| You have not connected your mailbox yet | No mailbox of yours is in Praxis. | [Connect Your Mailbox](#sc-setup-mine). |
| Not synced yet. | The mailbox was just connected. | Wait a minute, or press **Sync Now**. |
| No staff record linked | Your account is not tied to a person in HR, so your phones cannot be saved. | Ask your administrator to link it. |
| Failing to connect: | Praxis cannot reach your mail server. The reason follows, such as a wrong host name or port. | Press **Edit Settings** and check them, or ask your administrator. |
| Paused: the mail server refused this mailbox's password, so automatic syncing has stopped. Enter the password again to resume. | The password was refused. | Press **Edit Settings** and type the password again. For Microsoft or Google, connect the mailbox again. |
| Saved, but the test failed: | The settings are kept, but the test did not pass. | Check the reason, change the settings and **Test** again. |
| Nobody has been added yet. Only the owner can see this mailbox. | Nobody works this team mailbox yet. | Add people with **Add Someone**. |


#### Related

- [New Task From an Email](#ws-task-from-mail): a task made from a conversation in Mail.
- [Notifications](#ws-notifications): where a missed call or a new message is announced.
- [Tasks](#ws-tasks): where a task is worked.

```shot sc-chat
open: /comms
as: brice
crop: viewport
marks:
  1: navigation "Comms sections" | The tabs of Smart Comms
  2: button "New Conversation" | Starts a conversation
  3: textbox "Search conversations" | Finds a conversation
  4: text "Kribi Imports" | A pinned group with unread messages
  5: text "Missed voice call" | A call nobody answered
```

```shot sc-drawer
open: /
as: nadege
device: desktop
do:
  - click: nav[aria-label="Shortcuts"] button[aria-label^="Messages"]
  - wait: [data-comms-drawer="panel"]
  - wait: text "Kribi Imports"
crop: viewport
marks:
  1: tab "Chat" | Chat and Mail, one press apart
  2: button "Keep Open" | Keeps it open when you click elsewhere
  3: button "Minimise" | Shrinks it to a bar
  4: button "Open Full Page" | The full page
  5: button "Close" | Puts it away
```

```shot sc-chat-thread
open: /comms
as: brice
device: desktop
do:
  - click: text "Kribi Imports"
  - wait: textbox "Write a message"
crop: viewport
marks:
  1: button "Conversation Options" | The conversation's menu
  2: text "Duties are paid. The receipt is in the file." 2 | A reply quotes what it answers
  3: button "Add to Message" | Files, records and emoji
  4: textbox "Write a message" | Your message
  5: button "Record a voice note" | A voice note
```

```shot sc-chat-clean-up
open: /comms
as: brice
device: desktop
do:
  - click: text "Kribi Imports"
  - wait: textbox "Write a message"
  - fill: textbox "Write a message" = je vous envoi le document demain apres midi
  - click: button "Clean Up and Send"
  - wait: button "Keep Typing"
crop: viewport
marks:
  1: button "Clean Up and Send" | Appears once there are words in the box
  2: [role="dialog"] button:has-text("Clean Up and Send") | Corrects it and sends it
  3: button "Keep Typing" | Goes back to your message
```

```shot sc-chat-task
open: /comms
as: serge
do:
  - click: text "Patrick Etoundi"
  - wait: button "Open Task"
crop: viewport
marks:
  1: text "Pay the terminal charges for the Kribi container" | The task as it is now
  2: button "Open Task" | Opens it
  3: text "Automatic message" | Praxis wrote it for that person
```

```shot sc-chat-team-task
open: /comms
as: arlette
do:
  - click: text "Patrick Etoundi"
  - wait: button "Take It"
crop: viewport
marks:
  1: text "Answer the website request from Brasserie du Littoral" | Who is waiting
  2: button "Take It" | The task becomes yours
```

```shot sc-chat-mention
open: /comms
as: brice
device: desktop
do:
  - click: text "Kribi Imports"
  - wait: textbox "Write a message"
  - fill: textbox "Write a message" = Can you confirm the BL, @
  - wait: [data-mention-picker]
crop: viewport
marks:
  1: [data-mention-picker] | The members you can name
  2: textbox "Write a message" | Type @ to open the list
```

```shot sc-chat-person
open: /comms
as: brice
device: desktop
do:
  - click: button "About Nadège Tchouameni"
  - wait: button "Message"
crop: viewport
marks:
  1: button "Message" | Write to them
  2: text "Work" | Department, manager, local time
  3: text "Contact" | Work email and phones
```

```shot sc-chat-certify
open: /comms
as: brice
device: desktop
do:
  - click: text "Kribi Imports"
  - click: button "Conversation Options"
  - click: text "Print and Authenticate"
  - wait: text "What Will Be Printed"
  - wait: 1500
crop: modal
marks:
  1: label "Start Date and Time" | When it begins
  2: radiogroup "First message" | The first message to print
  3: radiogroup "Last message" | The last message to print
  4: text "What Will Be Printed" | What the PDF will hold
```

```shot sc-chat-group-info
open: /comms
as: brice
device: desktop
do:
  - click: text "Kribi Imports"
  - click: [data-header-info]
  - wait: button "Leave Group"
crop: viewport
marks:
  1: button "Add Group Description" | What the group is for
  2: button "Add People" | The owner and the admins
  3: button "Leave Group" | Anyone in the group
```

```shot sc-chat-call
open: /comms
as: brice
device: desktop
do:
  - click: text "Nadège Tchouameni"
  - wait: button "Review & Send"
crop: viewport
marks:
  1: button "Start a voice call" | Calls this colleague
  2: region "Call Summary: Review & Send" | The summary waiting for you
  3: button "Review & Send" | Opens it to review
```

```shot sc-call-record
open: /comms/calls/5c0a11ed-7e1e-4c00-8a11-0000000c0101
as: brice
device: desktop
marks:
  1: link "Open the Conversation" | Back to the conversation
  2: textbox "Summary" | What the call was about
  3: radio "French" | Rewrites it in the other language
  4: group "Key Points" | What was decided or raised
  5: group "Follow-Ups" | Who does what, by when
```

```shot sc-calls
open: /comms/calls
as: brice
device: desktop
marks:
  1: link "Call Settings" | Ringing on this device
  2: cell "Summary to Review" | A summary for you to send
  3: cell "Missed" | A call nobody answered
  4: button "Serge Ndzana" | Opens the call's record
```

```shot sc-mail
open: /comms/mail
as: nadege
device: desktop
crop: viewport
marks:
  1: button "Compose" | A new email
  2: [aria-label="Mail folders"] button:has-text("All Unread") | What is new in all your mailboxes
  3: [aria-label="Mail folders"] button:has-text("Notices") | Automatic mail, kept apart
  4: button "Filter" | Unread, flagged, mentioned or with a file
  5: text "Estelle Ngo Bikai" | An unread conversation
```

```shot sc-mail-all-unread
open: /comms/mail
as: nadege
device: desktop
do:
  - click: [aria-label="Mail folders"] button:has-text("All Unread")
  - wait: [aria-label="Conversations"] :text("To: operations")
crop: viewport
marks:
  1: [aria-label="Mail folders"] button:has-text("All Unread") | What is new in all your mailboxes, and how many
  2: [aria-label="Conversations"] :text("To: operations") | The address that received it, and that answers it
```

```shot sc-mail-thread
open: /comms/mail
as: nadege
device: desktop
do:
  - click: text "Estelle Ngo Bikai"
  - wait: button "Mark Unread"
crop: viewport
marks:
  1: button "Reply" | Answers the sender
  2: button "More reply options" | Reply All and Forward
  3: button "Archive" 2 | Out of the Inbox
  4: button "Conversation actions" | Move, link or turn into a record
  5: img "Verified Sender" | The address checked out
```

```shot sc-mail-certified
open: /comms/mail
as: nadege
device: desktop
do:
  - click: text "Kribi container: telex release"
  - click: button "Conversation actions"
  - click: menuitem "Make a Certified Copy"
  - wait: dialog
crop: modal
marks:
  1: button "Clear All" | Untick them all, then choose
  2: radiogroup "Language of the Copy" | English or French
  3: button "Issue Copy" | Makes the PDF
```

```shot sc-client-inbox
open: /comms/clients
as: brice
marks:
  1: radio "Waiting 2" | Waiting, Mine or All
  2: text "Brasseries Mont Fébé SA" | A client waiting for an answer
```

```shot sc-client-conversation
open: /comms/clients
as: brice
device: desktop
do:
  - click: text "Brasseries Mont Fébé SA"
  - wait: button "Add to the Reply"
crop: viewport
marks:
  1: button "Conversation Info" | Their account manager
  2: tab "General" | General, or one file
  3: button "Add to the Reply" | A file in your answer
  4: textbox "Reply to the client…" | Your answer
```

```shot sc-client-certify
open: /comms/clients
as: brice
device: desktop
do:
  - click: text "Brasseries Mont Fébé SA"
  - click: button "Print and Authenticate"
  - wait: text "What Will Be Printed"
  - wait: 1500
crop: modal
marks:
  1: radiogroup "First message" | The first message to print
  2: radiogroup "Last message" | The last message to print
  3: text "What Will Be Printed" | What the PDF will hold
```

```shot sc-setup
open: /comms/setup
as: josiane
device: desktop
crop: viewport
do:
  - wait: heading "Live Preview"
marks:
  1: navigation "Email setup sections" | Your own, or the company's
  2: button "Connect My Mailbox" | Connects your mailbox
  3: heading "Shared Mailboxes You Can Work" | Team mailboxes you were given
```

```shot sc-setup-company
open: /comms/setup
as: josiane
device: desktop
do:
  - click: button "Company Mail"
  - wait: button "New Shared Mailbox"
crop: viewport
marks:
  1: button "New Shared Mailbox" | A team address
  2: text "Not Set Up Yet" | Addresses you may want
  3: cell "Healthy" | How each mailbox is doing
  4: heading "Sending Addresses" | Who sends from where
```

```shot sc-signature
open: /comms/setup
as: brice
device: desktop
do:
  - wait: heading "Your Details"
marks:
  1: heading "Your Details" | From HR
  2: heading "What You Can Set" | Your phones
  3: heading "Live Preview" | How it looks
```

[Watch: setting up your signature](video:sc2-mail-and-setup@03:59)
