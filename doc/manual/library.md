---
title: Library
area: library
summary: Every document filed in Praxis in one place: find one, open it, upload a file or a new version, remove what is no longer needed, and restore it from the Trash within 30 days. And Learning, the official texts everyone in the company can read.
covers: client/src/features/vault/documents.tsx, client/src/features/vault/document-panel.tsx, client/src/features/vault/document-upload.tsx, client/src/features/library, client/src/components/reader, client/src/lib/document-library-api.ts, src/modules/vault/document_vault
---

The Library holds every document filed in Praxis, wherever it was filed: a client's licence, a supplier's
tax card, your own company's statutes, a staff member's CV, an operations file's bill of lading, an invoice,
a payslip, an email's attachment. Each one is listed once, under the name of the record it belongs to, so
you can find it without knowing where it was filed.

The Library has three tabs: **Documents**, where you find, open and file documents; **Learning**, the laws,
regulations and rules everyone in the company can read; and **Trash**, where a removed document waits 30 days
before it is deleted for good.

## Who Can Do What {#lib-access}

You see in the Library what your other access lets you open. A payslip follows Payroll, a client's paper
follows Clients, an operations file's document follows Operations, and an email's attachment follows the
mailboxes you read. Everyone sees the documents they uploaded themselves and the ones about them.

A [certified conversation](#sc-chat-certify) is seen only by the person who printed it, not by an
administrator or the CEO.

These are the roles a new company starts with; your administrator can change them in
[Control · Roles](/control/roles).

| Role | Upload | Remove and restore | Delete for good | Activity |
|---|---|---|---|---|
| Super Admin | Yes | Any document | Yes | Yes |
| Accountant | Yes | Suppliers' and your own companies' papers | No | No |
| HR | Yes | Staff papers | No | No |
| Finance, Management, Operations, Sales and the other roles | Yes | No | No | No |
| CEO | Yes | Any document | Yes | Yes |

**Remove** is offered on a document only to someone who may remove that kind: whoever may delete clients
removes a client's papers, suppliers a supplier's, corporate entities your own companies' papers, HR staff
papers, and whoever has full access to the Library removes anything. The **Trash** tab shows only to
someone who may remove something.

**Learning** needs no right of its own: everyone who can sign in reads and downloads its texts. Whoever may
upload adds your company's own texts there, and changes or removes the ones they added; the Super Admin and
the CEO change anybody's.

**Activity** (who opened, downloaded or uploaded what) is the vault administrators', the Super Admin and
the CEO. Whoever uploaded a file also sees its own activity.

[Watch: what the accountant sees in the Trash](video:lib1-library@04:17)

## Documents {#lib-documents screen=/library/documents}

Documents lists the documents you may open, newest first, with the one you pick open beside the list.

![The Documents list and an open document](shot:lib-documents)

| Part | What it shows |
|---|---|
| **Documents**, **Recent**, **Mail Attachments**, **Activity** | What the list holds: every document, the ones you opened lately, the attachments of the mailboxes you read, or who did what (vault administrators only, [The Activity View](#lib-activity)) |
| The search box | Finds a document by its name, its number or the client, supplier or person it belongs to |
| **More Filters** | Narrows the list further ([Find a Document](#lib-find)) |
| The tiles | **All**, **Added This Month**, **Pending Review**, **Expiring Soon** and **Signed**. Press one to show only those; press **All** to clear every filter |
| **Sort by** | The order of the list. In **Recent**, the list stays in the order you opened the documents |
| The areas | **Finance**, **Sales**, **Operations**, **Procurement**, **HR**, **Company**: the part of the business a document belongs to |
| The list | Each document by name, with its type, its area and the day it was added. **Expiring Soon**, **Expired** or **Pending** shows beside a document that needs attention |
| **Upload Documents** | Files new documents ([Upload Documents](#lib-upload)) |

A document is named from its record: its type, its number and who it belongs to, such as *Business
Licence / RCCM RC/DLA/2016/B/0417 · Brasseries Mont Fébé SA*. A file filed on the Library alone keeps
the title it was given.

A document from Ctrl+K, a notification or Praxis AI opens here, even when it is not on the page of the list
you see.

On a phone, the list fills the screen and the tiles are one row you swipe sideways. Press a document to
open it, and press back to return to the list.

[Watch: the Documents list](video:lib1-library@00:27)
[Watch: the Library on a phone](video:lib1-library@04:31)

### Where Documents Come From {#lib-sources}

You do not need to file a document twice. Whatever is filed on a record appears here by itself:

| Where it was filed | Where it shows in the Library |
|---|---|
| A client's or supplier's papers ([Papers and Scans](#mdp-documents)) | Named by the paper's type and number, under **Company** |
| Your own company's papers, on a corporate entity | The same, under **Company** |
| A staff member's papers, on their employee record or sent through their link | Named by the paper's type, under **HR** |
| An operations file's documents | Under **Operations**, with **Open Record** to the file |
| Invoices, quotations, purchase orders, payslips and the other documents Praxis prints | Under their area, named by their number |
| An email's attachment | In **Mail Attachments**, named by its file and the email's subject |
| A certified copy of emails | In **Mail Attachments**, with the emails' subject, for whoever may read the conversation ([Make a Certified Copy](#sc-mail-certified)) |
| **Upload Documents**, here | Under the area you chose |

[Watch: nothing is filed twice](video:lib1-library@01:03)

### Find a Document {#lib-find}

1. Open [Library · Documents](/library/documents).
2. Type a name, a number or a party in the search box. A document whose number matches exactly opens at
   once.
3. To narrow the list, press a tile or an area.
4. For anything else, press **More Filters**. ![More Filters](shot:lib-filters)

   | Filter | What it keeps |
   |---|---|
   | **Document Type** | One type |
   | **Belongs To** | The documents of one **Corporate Entity**, **Client**, **Supplier**, **Employee** or **Operations File** |
   | **Added From**, **Added To** | Added between two days |
   | **Status** | **Verified**, **Pending Review** or **Archived**. Archived documents show only here |
   | **Expiry** | **Expiring Soon** (within 60 days) or **Expired** |
   | **Format** | PDF, **Image** or **Office File** |
   | **Added By Me** | Only what you uploaded |
   | **Signed** | Only signed documents |

5. Press **Done**. **More Filters** then shows how many filters are on. Press **Clear Filters** to take
   them all off.

[Watch: finding a document](video:lib1-library@01:11)

### Open a Document {#lib-open}

1. In [Library · Documents](/library/documents), press a document. It opens beside the list, with a
   preview. ![An open document](shot:lib-document)
2. Press **Download** to save the file. It is saved under the name the list shows.
3. Press **Full Screen**, over the preview of a PDF, to read it over the whole screen
   ([Read Over the Whole Screen](#lib-reader)).
4. Press **Open Record** to go to the record it belongs to, if you may open it.

Under the preview:

| Part | What it shows |
|---|---|
| **Belongs To** | The record, or **Mail Subject** for an email's attachment |
| **Number**, **File Name**, **Added**, **Added By** | What the file is and who filed it |
| **Expiry Date**, **Tags** | When it expires, and the words it was tagged with |
| **Original File** | A heavy PDF is made lighter as it is uploaded. The file as it was sent can be downloaded here for 30 days |
| **Version** | Which version this is |
| **Versions** | Every version, newest first. Press an older one to see it |
| **Signatures** | Who signed it, for a signed document. A vault administrator may **Revoke** a signature, giving the reason |
| **Activity** | Who opened, downloaded or replaced it, for a vault administrator or the person who uploaded it |

![A document's versions](shot:lib-versions)

[Watch: opening a document](video:lib1-library@01:19)

### Upload Documents {#lib-upload needs="MOD-64 create"}

1. In [Library · Documents](/library/documents), press **Upload Documents**.
   ![Upload Documents](shot:lib-upload)
2. Under **Files**, choose one or more files: a PDF, an image, a text or an Office file, up to 25 MB each.
   Each file shows a preview and its progress.
3. Choose what it **Belongs To**:

   | Choice | What it does |
   |---|---|
   | **No Record** | Files it on the Library alone |
   | **Corporate Entity**, **Client**, **Supplier**, **Employee** | Files it as one of that record's papers: it shows on the record's Documents tab too. Offered only if you may change that register |
   | **Operations File** | Files it on an operations file |

4. Fill in the rest:

   | Field | What to enter | Needed |
   |---|---|---|
   | **Document Type** | What it is. For a record, the register's own types. **Add Document Type** adds a type, for whoever may change the Operating Standards | For a record |
   | **Area** | Where it belongs in the business, for a file of the Library alone or an operations file | Yes, then |
   | **Title** | Its name, for one file of the Library alone | Yes, then |
   | **Document Number** | The paper's own number, for a record's paper | No |
   | **Expiry Date** | When it stops being valid, `31/12/2027`. The Library warns 60 days before | No |
   | **Tags** | Words to find it by, separated by commas | No |

5. Press **Upload**. Each file shows its progress. When every file is in, the window closes and a message
   says what arrived.

[Watch: uploading a document](video:lib1-library@02:04)

### Upload a New Version {#lib-new-version needs="MOD-64 create"}

1. Open the document.
2. Press **Upload New Version**.
3. Choose the file and press **Upload**.

The new file takes the old one's place in the list. The old one stays under **Versions**. An email's
attachment, an archived document and a [signed paper](#lib-signed) have no new version.

[Watch: versions and a new version](video:lib1-library@01:44)

### Signed Papers {#lib-signed}

When the last person has signed a paper, such as a transit order, a delivery note or a contract, its PDF is
filed here by itself. That file never changes. It is the one everybody opens, prints and sends, and the one
the code printed on the paper is checked against.

A signed paper cannot be edited, and no file can be uploaded in its place. To correct one:

1. Open its record. On the document, **Open Record** takes you there.
2. On a transit order or a delivery note, press the open padlock, **Request Unlock**. Whoever may approve that
   paper can.
3. Give the **Reason** and press **Unlock and Edit**. Its form opens. Nothing changes until you save your
   correction.

It goes back to draft as version 2, with the same number, and is approved and signed again. The first
version stays on the record, on the **Signatures** tab, under **Earlier Versions**: **View Signed File**
opens it. Anybody who scans its code reads that it was replaced, by which version and when.

The other papers keep their own way: a credit note for an invoice, **Revise** for a quotation, **Request
Unlock** for a costing or a purchase order, an amendment for a contract.

| Message | What it means | What to do |
|---|---|---|
| This paper is signed, so it cannot be changed. | Somebody has signed it | The message says which way to correct it |
| This paper is out for signature, so it cannot be changed. | Somebody has the signing link | Cancel the signing request first |
| This paper is still a draft. | It was sent to be signed too early | Issue it first |

### Remove Documents {#lib-remove needs="MOD-64 delete or MOD-03 delete or MOD-04 delete or MOD-01 delete or MOD-12 delete"}

A removed document goes to the [Trash](#lib-trash), where it can be restored for 30 days.

1. In [Library · Documents](/library/documents), tick the documents to remove. **Select All** ticks every
   document on the page you may remove. Only those have a tick box.
2. Press **Remove** (it says how many). To remove the one open, press **Remove** beside **Download**.
3. Read the confirmation and press **Remove**. The document leaves the list at once, and the next one opens
   in its place. ![Remove's confirmation](shot:lib-remove)

The confirmation says what else happens:

- A client's, supplier's, corporate entity's or staff member's paper leaves that record's Documents tab
  too. A client's or supplier's compliance is checked again.
- An accounting, payroll, employment or signed document is named as a legal record, which the law asks you
  to keep. You may still remove it.
- An email that carries the file keeps its attachment.

A certified conversation cannot be removed: it is the copy a printed one is checked against.

A staff paper removed on the employee's own record goes to the Trash in the same way.

[Watch: removing a document](video:lib1-library@02:46)

### The Activity View {#lib-activity needs="MOD-64 approve"}

1. In [Library · Documents](/library/documents), press **Activity**.
2. Press **Opened**, **Downloaded**, **Uploaded**, **New Version** or **Archived** to see only that, or
   **All**. ![The Activity view](shot:lib-activity)
3. Press a line to open its document.

[Watch: the Activity view](video:lib1-library@03:20)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Moved to the Trash. | The document is in the Trash | Restore it from the [Trash](#lib-trash) within 30 days if needed |
| 2 moved to the Trash. 1 could not be removed. | Some documents went, some did not | Open the one left to see why |
| You may not remove this document. | You may not remove that kind of document | Ask whoever may remove it |
| That document is already in the Trash. | Someone removed it first | Nothing |
| A certified conversation is kept and cannot be removed. | It is the copy a printed one is checked against | Nothing |
| This file is not a PDF, an image, or an Office document | The file's type is not accepted | Save it as a PDF or an image and upload again |
| File is empty | The file has no content | Choose the right file |
| A newer version of this file exists. Replace that one. | Someone uploaded a version since you opened it | Open the newest version and press **Upload New Version** there |
| Some files did not upload. Try again. | A file did not reach the server | Press **Upload** again |
| Customs Brokerage Agreement 2027 is in the Library. | The file you titled is in | Nothing |
| 3 documents are in the Library. | Every file you chose is in | Nothing |
| No documents match | Nothing fits your search or filters | Press **Clear Filters** |

## Learning {#lib-learning screen=/library/learning}

Learning holds the official texts everyone in the company can read: laws, regulations and rules, by topic.
Each says its edition, its date and where it comes from. Some come with Praxis and are the same for every
company, marked **Included**; your company adds its own, marked **Added by Us**.

| Part | What it shows |
|---|---|
| **To Read** | The texts somebody asked you to read, with the day to read them by. Shown only when there is one |
| The topics | **All Topics**, or one: Customs, for example |
| **Region**, **Added By** | Only the texts of one region or country, and only the included ones or your own |
| The search box | Finds a text by its name, its region, its edition or its source, in French or in English |
| The list | The texts by topic, each with its region and its edition. **Search Being Prepared** shows on a scan whose words are still being read |
| The open text | **Read**, **Download**, and **Ask to Read** for whoever may ask others. Then its **Source**, its **Date of the Text** and its **Languages** |
| **Earlier Editions** | The editions a newer one took the place of. They can still be read, and are marked **Replaced** |
| **Who Has Read**, **Add a Document** | Shown to whoever may ask others to read, and to whoever may add a text |

A text in two languages opens in yours: **FR** and **EN** change it. A text that exists in one language only
says so.

### Read Over the Whole Screen {#lib-reader}

1. In [Library · Learning](/library/learning), press a text, then **Read**. In Documents, open a PDF and press
   **Full Screen**.
   ![A document read over the whole screen](shot:lib-reader)
2. Use the bar at the top:

   | Part | What it does |
   |---|---|
   | The button at the left | Opens **Chapters**, the chapters of the text, and **Highlights**, the sentences you marked. Press one to go to it |
   | **Search in this text** | Finds a word and counts where it is. The two arrows go from one to the next |
   | The page number | Type a page to go to it |
   | **Zoom In**, **Zoom Out**, **Fit Width** | The size of the page |
   | **Listen** | Reads the page aloud ([Listen to a Text](#lib-reader-listen)) |
   | **My Notes** | Opens your notes beside the page |
   | **Dark Pages** | White words on dark pages |
   | The ⋮ | **Copy Link to This Page**, **Download**, and for a text of Learning **Ask to Read** |

3. Press **Exit Full Screen** to go back.

The text opens next time at the page where you stopped. On a phone, **Chapters**, **Listen**, **My Notes** and
**Highlights** are at the bottom.

A scan can be read at once. Its words are read by Praxis in the background, and the search works when that is
done: the screen says how much time is left.

### Mark a Sentence or Keep It {#lib-reader-highlight}

1. Select words on a page.
2. Press a colour to highlight them, or **Add to My Notes** to keep the sentence in your notes, with the text
   and its page ([Keep a Sentence From a Document](#ws-notes-from-document)).

Only you see your highlights. Press one on the page to change its colour, or **Remove Highlight**.

### Listen to a Text {#lib-reader-listen}

1. Press **Listen**. It reads from the top of the page and goes on to the next one, lighting each sentence as
   it is read. To hear a sentence alone, select it and press **Listen** beside it.
2. Press **Pause** and **Go On**, or **Stop**.

The voice is the one of your phone or computer, and costs nothing.

### Ask People to Read a Text {#lib-ask}

A manager asks their own team. Whoever runs Training & SOPs, and the CEO, ask anybody.

1. Open the text in [Library · Learning](/library/learning) and press **Ask to Read**.
2. Choose **The Whole Text** or **Some Pages**, with the first and the last page.
3. Under **Who Should Read It**, tick the people. Someone with no login cannot be asked.
4. Set **To Read By**, and add a message if you want one.
5. Press the button, which says how many people you ask, such as *Ask 3 People*.

Each person gets a task for that day, and a reminder the day before. They open the text, read it, and press
**Mark as Read** above the page: their task is done.

**Who Has Read**, at the top of Learning, lists what you asked and who has read it or not yet. Whoever may ask anybody sees everyone's
requests there. Under an ask,
**Stop Asking** takes the task away from those who have not read it. You get one notification when everybody
has.

### Add a Text of Your Company {#lib-learning-add needs="MOD-64 create"}

1. In [Library · Learning](/library/learning), press **Add a Document**.
   ![Add a Document](shot:lib-learning-add)
2. Give its **Name in English**, its **Name in French**, or both. Choose its **Topic** and its **Region**, and
   press **Continue**.
3. Add the PDF, of 50 MB at most, and a second one for the other language if there is one. Praxis reads its words
   to find its **Language**: correct it if it is wrong.
4. Say under **Source** who published it, such as a ministry or your own company. Give the **Edition** and the
   **Date of the Text** if it has them.
5. Press **Publish**. Until then the text is a **Draft** that only whoever may add a text sees.

What is still missing is listed under **Before Publishing**.

On a text you added:

| Button | What it does |
|---|---|
| **Edit** | Corrects its name, its topic or its source |
| **New Edition** | Prepares the next edition. **Publish and Replace** puts it in the place of the old one for everyone at once, and can ask those who had to read the old one to read the new one |
| **Unpublish** | Nobody reads it any more. It stays as a draft |
| **Remove** | Sends it to the [Trash](#lib-trash) for 30 days |

A PDF filed on the Library alone can be moved here by whoever may remove it: open it in Documents and press
**Move to Learning**. It
leaves Documents when you publish it.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Nothing in Learning yet | No text is there yet | Press **Add a Document**, if you may |
| No documents match | Nothing fits your search or filters | Press **Clear Filters** |
| Search is being prepared. You can read in the meantime. | The words of the text are being read | Read it now, and search later |
| This text has no list of chapters. Search it, or go to a page. | Praxis found no chapters in it | Use the search or the page number |
| That document is no longer in Learning. | It was removed or unpublished | Nothing |
| Nobody to ask | Nobody under you has a login | Ask your administrator |
| This device could not read the page aloud. Try again in a moment. | The voice of the phone or computer did not answer | Press **Listen** again |

## Trash {#lib-trash screen=/library/trash needs="MOD-64 delete or MOD-03 delete or MOD-04 delete or MOD-01 delete or MOD-12 delete"}

The Trash lists what was removed and may still come back: the documents you may remove, newest first.

![The Trash](shot:lib-trash)

| Column | What it shows |
|---|---|
| **Document** | The document's name |
| **From** | The client, supplier, company or person it was removed from |
| **Removed By**, **Removed** | Who removed it, and when |
| **Days Left** | Days before it is deleted for good. **Today** is the last day |

The texts of your company removed from [Learning](#lib-learning) have a list of their own at the top, for
whoever may add one.

You see only the kinds of document you may remove: an Accountant sees suppliers' papers and your own
companies' papers, nothing else.

![The Trash as an Accountant](shot:lib-trash-accountant)

[Watch: the Trash](video:lib1-library@03:43)

### Restore a Document {#lib-restore}

1. Open [Library · Trash](/library/trash).
2. Press **Restore** on the document's row.

A record's paper goes back on its record exactly as it was: its number, its dates, its verification. A file
of the Library alone goes back to the Library.

[Watch: restoring a document](video:lib1-library@03:53)

### Delete a Document for Good {#lib-delete needs="MOD-64 delete"}

1. Open [Library · Trash](/library/trash).
2. On the document's row, press the ⋮, then **Delete for Good**.
3. Read the confirmation and press **Delete for Good**. ![Delete for Good's confirmation](shot:lib-delete)

> **Important:** The file and its record in the Library are deleted at once. It cannot be restored
> afterwards.

A file an email still carries, or a signature was made on, keeps its stored copy for that email or
signature. It leaves the Trash and never returns to the Library.

[Watch: deleting a document for good](video:lib1-library@04:00)

### After 30 Days {#lib-purge}

Every night Praxis deletes for good what has been in the Trash for 30 days, in LIVE and in TEST. Nothing
asks first. Restore a document before its **Days Left** run out.

[Watch: the nightly purge](video:lib1-library@04:11)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Business Licence 2023 is back on its record. | The paper is back on its record | Nothing |
| Port Tariff 2025 is back in the Library. | The file is back in the Library | Nothing |
| Port Tariff 2025 is deleted for good. | It is gone | Nothing |
| The corporate entity this document belonged to no longer exists, so it cannot be put back. | Its record was deleted since | Upload the file again where it belongs |
| This document is already back on its record. | Someone restored it first | Nothing |
| That document is not in the Trash. | It was restored or deleted meanwhile | Nothing |
| Nothing in the Trash matches | Nothing fits your search | Clear the search box |
| Port Security Rules is back in Learning. | The text is back in Learning, as it was | Nothing |
| The Trash is empty | Nothing was removed in the last 30 days | Nothing |

#### Related

- [Papers and Scans](#mdp-documents): a client's or supplier's papers.
- [Control · Roles](/control/roles): who may remove documents.

```shot lib-documents
open: /library/documents
as: josiane
marks:
  1: radiogroup "Document View" | What the list holds
  2: textbox "Search name, number or party" | Find by name, number or party
  3: button "More Filters" | Narrow the list further
  4: radiogroup "Area" | The part of the business
  5: button "Upload Documents" | File new documents
```

```shot lib-filters
open: /library/documents
as: josiane
device: desktop
do:
  - click: button "More Filters"
  - wait: dialog
crop: modal
```

```shot lib-document
open: /library/documents
as: josiane
device: desktop
do:
  - fill: textbox "Search name, number or party" = RC/DLA/2016
  - wait: 1500
  - click: text "Business Licence / RCCM RC/DLA/2016/B/0417 · Brasseries Mont Fébé SA"
  - wait: 1500
crop: viewport
marks:
  1: button "Download" | Save the file
  2: button "Open Record" | Go to the client
  3: button "Upload New Version" | Replace it with a newer file
  4: button "Remove" | Send it to the Trash
```

```shot lib-versions
open: /library/documents
as: brice
device: desktop
do:
  - fill: textbox "Search name, number or party" = Port Tariff 2027
  - wait: 1500
  - click: text "Port Tariff 2027"
  - wait: css=button[aria-label="Zoom In"]:not([disabled])
  - wait: 1500
  - scroll: text "Versions"
crop: viewport
```

```shot lib-reader
open: /library/documents
as: brice
device: desktop
do:
  - fill: textbox "Search name, number or party" = Port Tariff 2027
  - wait: 1500
  - click: text "Port Tariff 2027"
  - wait: css=button[aria-label="Zoom In"]:not([disabled])
  - wait: 1500
  - click: button "Full Screen"
  - wait: 3000
crop: viewport
marks:
  1: textbox "Search in this text" | Finds a word
  2: button "My Notes" | Your notes beside the page
  3: button "Dark Pages" | White words on dark pages
  4: button "Exit Full Screen" | Back to the document
```

```shot lib-learning-add
open: /library/learning
as: josiane
device: desktop
do:
  - click: button "Add a Document"
  - wait: dialog
crop: modal
marks:
  1: textbox "Name in English" | One language is enough
  2: combobox "Topic" | Where it shows in the list
  3: button "Continue" | Then add the PDF
```

```shot lib-upload
open: /library/documents
as: josiane
device: desktop
do:
  - click: button "Upload Documents"
  - wait: dialog
crop: modal
marks:
  1: combobox "Belongs To" | Which record it is filed on
  2: combobox "Document Type" | What it is
  3: combobox "Area" | Where it belongs in the business
```

```shot lib-remove
open: /library/documents
as: josiane
device: desktop
do:
  - fill: textbox "Search name, number or party" = RC/DLA/2016
  - wait: 1500
  - click: text "Business Licence / RCCM RC/DLA/2016/B/0417 · Brasseries Mont Fébé SA"
  - wait: 1000
  - click: button "Remove"
  - wait: dialog
crop: modal
```

```shot lib-activity
open: /library/documents
as: patrick
device: desktop
do:
  - click: radio "Activity"
  - wait: 1500
  - click: radio "Downloaded"
  - wait: 1500
crop: viewport
marks:
  1: radiogroup "Activity" | Only one kind of action
```

```shot lib-trash
open: /library/trash
as: josiane
marks:
  1: searchbox "Search the Trash" | Find a removed document
  2: button "Restore" | Put it back where it was
  3: text=/^\d+ days$/ >> visible=true | Before it is deleted for good
```

```shot lib-trash-accountant
open: /library/trash
as: lydie
device: desktop
crop: viewport
```

```shot lib-delete
open: /library/trash
as: josiane
device: desktop
do:
  - click: [aria-label^="Actions for"]
  - click: menuitem "Delete for Good"
  - wait: dialog
crop: modal
```
