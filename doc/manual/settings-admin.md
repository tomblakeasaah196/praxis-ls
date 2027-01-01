---
title: Settings & Admin
area: settings
summary: Your company's look on every screen, the sign-in page, the installed app and the public website; how document numbers read; the signature boxes papers print; how documents print; calls; and which modules your company has.
covers: client/src/features/settings/appearance-page.tsx, client/src/features/settings/login-editor.tsx, client/src/features/settings/pwa-page.tsx, client/src/features/settings/pwa, client/src/features/settings/numbering.tsx, client/src/features/settings/numbering-renumber.tsx, client/src/features/settings/document-templates-page.tsx, client/src/features/settings/calls-page.tsx, client/src/features/settings/catalogue-page.tsx, client/src/features/settings/website-pages.tsx, client/src/features/settings/website-page-card.tsx, client/src/features/settings/website-card-parts.tsx, client/src/features/settings/website-nav.tsx, client/src/features/settings/website-registry.ts, src/modules/security/numbering_setting, src/services/numbering.service.js
---

Settings & Admin is where your company's administrator makes Praxis your company's own: its colours and
logo on every screen, its sign-in page, its installed app and its public website. It is also where
document numbers are shaped, where documents are given their print look, and where you see which modules
your company has. Everyone opens **Calls** here for their own call preferences; the other tabs are for
the people who look after the company's setup.

Open it from the ribbon: **Configure**, then **Settings & Admin**. Its tabs run in this order:
**Appearance**, **Login Screen**, **App & PWA**, **Website Pages**, **Numbering & Signatures**, **Document
Templates**, **Calls** and **Module Catalogue**.

## Who Can Do What {#set-access}

These are the roles a new company starts with; your administrator can change them in
[Control · Roles](/control/roles).

| Role | Appearance, Login Screen, App & PWA, Numbering & Signatures, Document Templates, Module Catalogue | Website Pages | Calls |
|---|---|---|---|
| Super Admin | See and change | See, change and publish | Own preferences, and the company's call settings |
| Management | See | See | Own preferences |
| CEO | Everything | Everything | Everything |
| Every other role | Not shown | Not shown | Own preferences |

A button you cannot use is not drawn. Someone who can only see a tab finds every field filled in and
greyed, with no **Save Changes**, no **Publish** and no **Set Starting Number**.

The website has its own grant, separate from the rest of Settings, so your administrator can give the
website to a marketing colleague without the rest of Settings.

> **Important:** Appearance, Login Screen, App & PWA and Website Pages are the same in TEST and LIVE. A save
> in either changes the real look, the real sign-in page, the real app and the real website. Each of these
> screens says **Same in Test and Live.** at the top.

[Watch: the tabs, and who sees them](video:set1-settings-admin@00:31)

## Appearance {#set-appearance screen=/settings/appearance}

Appearance is your company's look in Praxis: its name, colours, logos and fonts. It reaches every screen,
the sign-in page, the installed app, the documents Praxis prints and the emails it sends.

![The Appearance tab](shot:set-appearance)

| Part | What it is |
|---|---|
| **Identity** | **Display Name**, the name shown across the app and on the sign-in page, and **Theme Mode** |
| **Theme Mode** | **Dark** or **Light**: the look for anyone who has not picked their own under [My Appearance](/workspace/my-appearance). People who picked keep their choice |
| **Colours** | The brand colours: **Primary**, **Text on Primary**, **Secondary**, **Accent**, **Accent Deep**, **Accent Glow**, **Info**, **Success**, **Warning** and **Danger** |
| **Logos & Favicon** | **Logo**, **Alt Logo** (shown instead of the logo in the dark theme: the sidebar, the sign-in page, the website footer and the client portal) and **Favicon**, the small picture in the browser tab |
| **Typography & Shape** | **Display Font**, **Body Font** and **Mono Font**, and **Corner Radius** |
| **Email Subjects** | How the subject reads on the emails that carry a paper or ask for a signature: **Slashes**, **Sentence** or **Action First**, each with an example |
| **Preview** | How the choices look together, before you save |

### Change Your Company's Look {#set-appearance-change needs="MOD-70 edit"}

1. Open [Settings & Admin · Appearance](/settings/appearance).
2. Change **Display Name** if your company's name has changed.
3. Under **Colours**, type a colour as a hex code with its `#`, such as `#F5821F`, or press the swatch
   beside it to pick one.
4. Under **Logos & Favicon**, press **Replace** to load a new picture, or **Clear** to remove it. An empty
   slot reads **Drop an image or click to upload**. The smallest size it needs is written under it: a
   favicon needs at least 512 by 512 pixels.
5. Under **Typography & Shape**, pick a font from each list, or tick **Use a custom font stack** to type
   your own.
6. Check the **Preview**, then press **Save Changes**.

Other people see the new look the next time they open the app. Documents printed from then on carry the
new logo and colour; a document already issued keeps the look it was printed with.

### Which Logo Prints {#set-appearance-printed}

The logo here is your main logo. A company can also have its own, set on its record under
[Corporate Entities](#mdp-entities). On documents and email signatures, a company prints:

1. its own logo, when its record has one;
2. the main logo, when it has none;
3. its name, when there is no logo at all.

**Which Logo Prints**, under **Logos & Favicon**, names the companies that print their own logo. Changing the
main logo does not change their documents. To make one of them print the main logo, press **Use the Main
Logo** beside it, then **Use the Main Logo** again to confirm. Its own logo is taken off its record; copies
already sent or filed do not change.

### Choose How Email Subjects Read {#set-appearance-subjects needs="MOD-70 edit"}

1. Open [Settings & Admin · Appearance](/settings/appearance) and go to **Email Subjects**.
2. Pick a style. Each shows the same email written its way:

| Style | Example |
|---|---|
| **Slashes** | Transit order // ABC-TRO-2027-0001 // Signature required |
| **Sentence** | Transit order ABC-TRO-2027-0001: signature required |
| **Action First** | [Signature required] Transit order ABC-TRO-2027-0001 |

3. Press **Save Changes**.

A company that has not picked has **Slashes**. The choice is for everybody, and holds for the next emails:
transit orders, delivery notes, quotations, signature requests with their reminders and codes, payslips
and signed employment contracts. The subject is in the language of the paper. Where a window lets you
write the subject before sending, it opens on this one and you can still change it.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Use a hex colour with its #, like #F5821F. | A colour is not a hex code | Type it as `#` and six characters |
| Too small: this picture is 500 by 500 pixels. Load a larger one. (for example) | The favicon would be blurred, and a browser may refuse it as the app's icon | Load a square picture of at least 512 by 512 pixels |
| The saved look did not load. | The screen could not read your company's look | Reload the page |
| Leave without saving? | You are leaving with changes not saved | Press **Keep Editing**, then **Save Changes** |

[Watch: Appearance](video:set1-settings-admin@01:26)

## Login Screen {#set-login screen=/settings/login}

Login Screen is the page your people see before they sign in. It wears your logo and colours from
Appearance; here you choose its words and its picture.

![The Login Screen tab](shot:set-login)

| Part | What it is |
|---|---|
| **Words** | **Headline** and **Subtext**: the words on the sign-in page. Left empty, the page shows a standard line with your company's name |
| **Layout** | **Centered**, the form alone in the middle, or **Split**, the form beside your picture |
| **Background Image** | The picture behind or beside the form. **Replace** loads another; **Clear** removes it |
| **Show Logo** | Whether your logo sits above the form |
| **Accent Override** | A colour for the sign-in page only, when it should differ from your **Primary** |

### Change the Sign-in Page {#set-login-change needs="MOD-70 edit"}

1. Open [Settings & Admin · Login Screen](/settings/login).
2. Type the **Headline** and the **Subtext**.
3. Choose **Centered** or **Split**, and load a **Background Image** if you want one.
4. Press **Save Changes**. Open the sign-in page in a private window to see it.

[Watch: the sign-in page](video:set1-settings-admin@02:05)

## App & PWA {#set-pwa screen=/settings/pwa}

App & PWA is how Praxis looks once someone installs it on a phone or a computer: its icon, its name, its
launch screen and the messages around installing and going offline. It has six tabs.

![The App & PWA tab](shot:set-pwa)

| Tab | What it holds |
|---|---|
| **Icon** | **App Icon**, the picture the icon is made from; **Framing** (**Zoom**, **Safe-Zone Padding**, **Nudge Left or Right**, **Nudge Up or Down**, **Padding (Plain Icon)**, **Corner Rounding (Plain Icon)**) and **Backgrounds** (**Plain Icon Background**, **Maskable Background**). The previews show the icon as each phone crops it; **Show the Maskable Safe Zone** draws the part every phone keeps |
| **Identity** | **App Name**, **Short Name** (under the icon on a home screen) and **Description**; **Display Mode** and **Orientation**; **Theme Colour** and **Launch Background** |
| **Title Bar** | The colour of the installed app's title bar, for the **Dark Theme** and the **Light Theme** |
| **Splash** | **Show a Branded Launch Screen**, its **Animation**, **Tagline**, **Background**, **Minimum Hold** and **Show the Progress Bar** |
| **Install** | **Show the Install Prompt**, and its **Title**, **Body**, **Body (iOS)** and **Button** |
| **Offline** | **Offline Notice**, **Ready Offline Confirmation**, and the update message: **Update Title**, **Update Body** and **Update Button** |

### Change the Installed App {#set-pwa-change needs="MOD-70 edit"}

1. Open [Settings & Admin · App & PWA](/settings/pwa).
2. On **Icon**, load a square picture of at least 512 pixels. Move **Zoom** and **Safe-Zone Padding** until
   the artwork sits inside the circle in every preview.
3. Change what you need on the other tabs.
4. Press **Save Changes**.

A phone that already has the app picks up the new icon and name the next time it updates the app, which
can take a day.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| The source image isn't square | The picture is wider or taller than it is high | Load a square picture, or accept the empty space on two sides |
| Smaller than 512px | The picture is too small for the install prompt | Load a picture of at least 512 by 512 pixels |
| The saved app design did not load. | The screen could not read the app's design | Reload the page |

[Watch: the installed app](video:set1-settings-admin@02:23)

## Website Pages {#set-website screen=/settings/website}

Website Pages is your company's public website, page by page. Each page has one card holding only what
that page shows: its photographs, its words, its sections and how it appears in search results.

![The Website Pages list](shot:set-website)

| Part | What it is |
|---|---|
| **Pages** | The website's pages: Home, About, Services, Partners, Trust, Careers, Insights, Contact, Track, Quote, Our Work, Verify and Legal. Each says what a visitor sees: **Standard Page** or **Published** |
| **Whole Site** | **Site Options** (languages, the header, the page shown for an address that does not exist) and **SEO and AI** (the summary search engines and AI assistants read) |
| The sections beside the list | **About**, **Proof**, **Insights**, **Documents**, **Social**, **Theme** and **Wording**: what several pages share |

On a phone, the sections are one **Section** list at the top, and a page's card opens full screen.
![Website Pages on a phone](shot:set-website-phone)

A **Standard Page** is on your website with the standard wording. Your own words show once you publish
the page.

If your company does not have the website, the list says **The public site is off**: pages can be written
and published, but nothing serves them until Praxis switches the website on for your company.

> **Note:** Praxis sets the languages your website and client portal may be in, apart from your papers:
> English, French or both. With both, you choose on **Site Options** what your website offers. With one,
> the website, the client portal and the emails they send are in that language, no switch is shown, and
> **Site Options** says which it is. On a website in French only, a text with no French yet shows in
> English until you write it. To change it, ask from [Support & Feedback](/support).

### Change a Page {#set-website-page needs="MOD-80 edit"}

1. Open [Settings & Admin · Website Pages](/settings/website).
2. Press the page in the list. Its card opens. ![A page's card](shot:set-website-page)
3. Under **Photographs**, press **Choose a file**, or drag a picture onto the box, to load the page's photograph. Say
   **Where This Photograph Came From**, and describe it in **Description (English)** and **Description
   (French)** for people who cannot see it.
4. Change the words: the **Hero** (**Eyebrow**, **Headline**, **Opening Line**, **Button** and **Button Goes To**)
   and the page's own parts, such as **Figures** and **How It Works** on Home.
5. Under **Search and Sharing**, type the **Search Title** and **Search Description** that search
   engines and shared links show.
6. Press **Save**. **Discard Changes** puts the card back as it was saved.

A field left empty shows the standard wording, written faintly inside it.

[Watch: changing a page](video:set1-settings-admin@03:02)

### Publish a Page {#set-website-publish needs="MOD-80 edit"}

1. Open the page's card on [Settings & Admin · Website Pages](/settings/website).
2. Press **Publish**. **Put this page live?** asks you to confirm.
3. Press **Publish Page**. Visitors read your words from now on.

To go back to the standard wording, press **Unpublish** and confirm with **Unpublish Page**. Your words
are kept for when you publish again.

[Watch: publishing a page](video:set1-settings-admin@03:49)

### What Several Pages Share {#set-website-sections needs="MOD-80 view"}

| Section | What it holds |
|---|---|
| **About** | The story on the About page: **Positioning**, **Our Story**, **How We Work**, **The Leader's Message**, **Offices**, **Who We Move For**, **Standards and Closing**, **Mission and Vision**, **Timeline**, **ESG**, **About Photographs**, **Group Leadership** and **Company Leadership** |
| **Proof** | **Partners and Clients**, and **Certifications and Licences**: the credentials the About page, the homepage, the Trust page, the footer and the SEO and AI card show. An expired certification leaves the site by itself |
| **Insights** | Articles and announcements. **New Article** writes one; **Import** loads one from a file. Press an article to open it: **Publish** is at the top of its page, and **Unpublish** and **Delete** are in the ⋮. A published article is deleted only once it is unpublished |
| **Documents** | **Trust Documents**: your policies and privacy policy, each with a draft you edit and a published copy visitors read |
| **Social** | **Footer Links**: one link per platform. A blank link is not shown |
| **Theme** | **Website Theme**: **Brand Colours**, **Type**, **Shape and First Impression** and **Labels**, with a light and a dark preview. Praxis darkens a colour that would be hard to read and says what it changed |
| **Wording** | **Website Wording**: every heading and sentence around your content that no page card edits, such as the menu, the footer and the forms |

Each fact is edited in one place. The credentials, for example, are kept only in **Proof**, and the
pages that show them pick them from there.

### Ports on the Quote Form {#set-website-ports needs="MOD-70 edit"}

A sea or air quote request on the website, or in the client portal, searches the list of the world's
ports and airports. When a port is not found, the request keeps what the visitor typed, and Sales see it
as a port to confirm.

To accept only ports from the list:

1. Open [Settings & Admin · Website Pages](/settings/website) and press **Contact**.
2. Under **Ports on the Quote Form**, switch **Ports Must Be Chosen From the List** on. It saves at once.

Leave it off if you prefer a request with an unknown port to no request at all. The website picks the
change up within five minutes.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Put this page live? | You pressed **Publish** | Press **Publish Page** to publish, or cancel |
| Take this page's words down? | You pressed **Unpublish** | Press **Unpublish Page**, or cancel |
| The public site is off | Your company does not have the website yet | Ask Praxis to switch it on |
| Leave without saving? | You are leaving a card with changes not saved | Press **Keep Editing**, then **Save** |

[Watch: what several pages share](video:set1-settings-admin@03:59)
[Watch: the website on a phone](video:set1-settings-admin@04:14)

## Numbering & Signatures {#set-numbering screen=/settings/numbering}

Numbering & Signatures has two tabs. **Numbers** decides how each numbered document reads: an invoice, a
receipt, a purchase order. **Signatures** decides which signature boxes each paper prints
([Choose the Signature Boxes](#set-signature-boxes)).

A number is your company's **Document Prefix**, then the code, the year and the counter, such as
`SLS-INV-2026-00042`. Each of your companies counts on its own, so two companies in your group never
print the same number.

![The Numbering & Signatures tab](shot:set-numbering)

| Part | What it is |
|---|---|
| **Document Type** | The document whose numbering you see, grouped as **Documents**, **People**, **Client and Supplier Codes** and **Company and Party Documents** |
| **Code** | Printed after the company's Document Prefix, such as `INV`. Leave it empty to leave it out |
| **Year** | How the year reads after the code. Each choice is shown as it prints: `CL-2026`, `CL-26`, `CL2026` or `CL26` |
| **Padding** | How many digits the counter shows: `4` prints `0042` |
| **Reset** | **Every Year**, the counter starts again from 1 each year, or **Never** |
| **Separator** | The character between the parts, such as `-` or `/`. Leave it empty to join them: the box then reads **None** |
| The companies table | Each of your companies, its **Next Number** and its **Starting Number** |
| **Signature Boxes** | The signature boxes the papers of this series print, when it has a paper that is signed |

The **Document Prefix** itself belongs to each company, on
[Master Data · Corporate Entities](/master/corporate-entities).

Praxis never repeats a number and never skips one. A number is given once, when a document is issued:
for most papers, at their last approval. A draft has none, and a document keeps the number it printed even if the numbering changes later. TEST
and LIVE each keep their own counters, so you can practise in TEST.

### Change How Numbers Read {#set-numbering-change needs="MOD-70 edit"}

1. Open [Settings & Admin · Numbering & Signatures](/settings/numbering).
2. Pick the **Document Type**.
3. Change the **Code**, **Year**, **Padding**, **Reset** or **Separator**. The companies table shows the
   next number as it will read.
4. Press **Save Scheme**. If numbers have already been issued, Praxis lists each company's next
   number before and after. Press **Change Numbering**, or **Keep As Is**.

Numbers already issued keep theirs. A new **Reset** keeps its own counter, so it starts again from 1.

> **Tip:** For client codes that read `SLS-CL26-001`, pick **Client Code**, type `CL` in **Code**, choose
> `CL26` in **Year**, type `3` in **Padding** and choose **Every Year** in **Reset**. The first client of
> 2027 is then `SLS-CL27-001`.

[Watch: how numbers read](video:set1-settings-admin@04:30)

### Renumber Client Codes Already Given {#set-numbering-renumber needs="MOD-70 edit"}

A new form applies to the next clients only. You can also give your past clients codes of that form.

1. Open [Settings & Admin · Numbering & Signatures](/settings/numbering) and pick **Client Code**. Press
   **Save Scheme** first if you have just changed it.
2. Press **More Options**, then **Renumber Past Codes**.
3. Read the list: each client with its **Old Code** beside its **New Code**, in the order the clients were
   created. Nothing has changed yet.
4. Press **Renumber** followed by the number of clients, or **Keep As Is**.

A client whose code is printed on an issued costing keeps it, and the list names the costing. The old code
still finds the client in the search box and in the Clients list. Each change is written to the audit log.

### Continue a Series Started Elsewhere {#set-numbering-start needs="MOD-70 edit"}

When your company moves to Praxis part way through a year, its invoices can carry on from the last number
it issued before.

1. Open [Settings & Admin · Numbering & Signatures](/settings/numbering) and pick the **Document Type**.
2. Press **Set Starting Number** on the company's row.
3. Type the number the next document should take, such as `312`, and press **Continue**.
4. Praxis shows the next number in full. Press **Set Starting Number**.

> **Important:** The starting number can be changed only until that series issues its first document of
> the year. After that it is fixed, and the button is gone. Each change is written to the audit log.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Already used by … | Another document type uses this code, so their numbers could be the same | Choose another code |
| No spaces in a code. | The code has a space | Remove it |
| Use punctuation, like - or /. | The separator is a letter or a digit | Type a punctuation mark, or leave it empty |
| Enter a whole number from 1. | The starting number is not a whole number | Type `1` or more |
| Save the scheme first: past codes follow the saved one. | You changed the scheme and have not saved it | Press **Close**, then **Save Scheme** |
| Every client code already reads this way. | There is nothing to renumber | Nothing |
| This series has already issued a number this year, so its starting number can no longer change. | The series has started | Nothing: the counter carries on from the last number |

[Watch: continuing a series](video:set1-settings-admin@05:04)

### Choose the Signature Boxes {#set-signature-boxes needs="MOD-70 edit"}

1. Open [Settings & Admin · Numbering & Signatures](/settings/numbering?tab=signatures) and press
   **Signatures**. Every paper that is signed is there, by family.
   ![The signature boxes of each paper](shot:set-signature-boxes)
2. On the paper's line, tick the boxes to print, and untick those to leave out:

   | Box | Whose signature |
   |---|---|
   | **Our Signature** | Your company's |
   | **Others Who Sign** | The client's, the supplier's, the employee's or the person's who receives it. On a purchase order, it prints once the supplier signs |

Each tick is saved at once, for all your companies.

A paper with a padlock, such as a transit order, a delivery note or an employment contract, always prints its
boxes: it means nothing without its signature.

> **Note:** The choice changes only what is drawn on the papers printed from then on. It changes nothing about
> who signs or how, and a paper already signed stays as it is. A signed paper whose box is left out still
> prints the code that proves its signature.

## Document Templates {#set-templates screen=/settings/document-templates}

Document Templates is how every document Praxis prints looks: invoices, receipts, payslips, contracts,
reports. You set it once for all your companies, and change it for one company where it differs.

![The Document Templates tab](shot:set-templates)

| Part | What it is |
|---|---|
| **Document** | The document you are shaping |
| **Entity** | **All entities (default)**, or one of your companies. Its letterhead, Document Prefix and bank details print on the preview |
| **Preview** | **Sample data**, or one of your own documents of that type, to see it with real figures |
| **Brand** | **Accent Colour** |
| **Language** | **Français** or **English**, or **Entity default** to use the company's own language. A document prints in one language. It is not there when your company writes that kind of document in one language only |
| **Paper** | **A4** or **Letter**, and the **Margin** in millimetres |
| **Show Logo** | Whether the logo prints |
| **Sections** | **Notes**, **Bank Details**, **Terms & Conditions** and **Verify QR Line**. **Choose the Signature Boxes** opens the **Signatures** tab, where the signature boxes of every paper are chosen ([Choose the Signature Boxes](#set-signature-boxes)) |
| **Content** | **Footer Text**, **Terms Text**, **Signatory Name**, **Signatory Title** and **Watermark** |
| **Company Seal** | Kept on [My Signature](/workspace/my-signature), with who may apply it. **Open My Signature** goes there |

Dates on every document print day first, such as `27/07/2026`.

> **Note:** The Praxis team can set your company's papers to English only, French only or both, for each
> family of papers: official, staff, business and internal. With one language, every paper of that family
> is written in it, whichever client or employee it is for, and so are the email that carries it and the
> page where it is signed. No screen asks for a language then. A quotation or a contract already written in
> the other language keeps its own. To change it, ask from [Support & Feedback](/support).

### Shape a Document {#set-templates-change needs="MOD-70 edit"}

1. Open [Settings & Admin · Document Templates](/settings/document-templates).
2. Pick the **Document**.
3. Leave **Entity** on **All entities (default)** to change it for every company, or pick one company.
4. Change what you need. The preview shows the pages that print, and follows each change.
5. Press **Save**. The button then reads **Saved**.

**Generate PDF** downloads the preview as a PDF so you can check it on paper. It keeps nothing.

For one company that has its own settings, **Use the Default** removes them, and it prints with the
default again.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Template saved | Your changes are saved | Nothing |
| PDF downloaded | The preview was downloaded | Open it from your downloads |
| Use the default for this entity? | You pressed **Use the Default** | Press **Use the Default** to confirm, or cancel |
| This entity now follows the default | That company prints with the default | Nothing |
| Discard unsaved changes? | You changed the document or company with edits not saved | Press **Discard Changes**, or cancel and **Save** |

[Watch: shaping a document](video:set1-settings-admin@05:48)

## Calls {#set-calls screen=/settings/calls}

Calls is everyone's tab: your own call preferences, and your company's call settings. Only a settings
administrator can change the company's; everyone else sees them for reference.

![The Calls tab](shot:set-calls)

| Part | What it is |
|---|---|
| **This Device** | Whether calls can ring on the device you are using, even with the app closed, and what to fix if not. **Send a test ring** makes it ring |
| **Test Calls** | For whoever may test Smart Comms: **Run the test** checks every step of a call on this device and on the server, and names the one that is broken |
| **Call Screen** | How a voice call looks for everyone in your company: **Route**, both people joined by a line, or **Portrait**, the other person's photo, large. An administrator's choice is saved at once, and each person sees it the next time they open Praxis |
| **Yard Noise Filter** | A stronger noise filter for calls from a noisy yard. **Company Setting** (**Filter calls by default**) applies to everyone who has not chosen; **My Preference** is yours: **Follow the Company**, **Always On** or **Always Off** |
| **Call Privacy** | **Relay-Only Calls**: send every call through your company's relay, so no network address is shared |
| **Call Recording** | **Record and summarise calls**, **Send each summary by itself**, **Keep Recordings for (Days)** and **Keep Transcripts for (Days)** |
| **How Calls Are Processed** | Whether call data leaves Praxis. A settings administrator also reads which outside companies receive it, and for what |
| **My Call Preferences** | **Do not disturb**, **Quiet hours** and **Hide my last seen** |
| **Erase a Person's Call Records** | For a data-protection request: erases one person's call records. The erasure is written to the audit log |

When an administrator turns **Record and summarise calls** on, Praxis asks first: tell your staff in writing
that their calls are recorded, then press **Turn On Recording**. From then on both people are told that the
call is recorded, before it is answered and during all of it. The person who calls may untick **Record This
Call** while it rings.

The company's settings here are the same in TEST and LIVE: a call is real in both.

**Send each summary by itself** starts ticked: when a whole recorded call was transcribed, its summary goes
into the conversation as soon as it is ready. A summary with missing minutes always waits for the person who
called. Untick it, and every summary waits for that person to
[check and send it](#sc-calls-summary).

### Set Your Own Call Preferences {#set-calls-mine needs="MOD-64V view"}

1. Open [Settings & Admin · Calls](/settings/calls).
2. Under **Yard Noise Filter**, choose **Follow the Company**, **Always On** or **Always Off**.
3. Under **My Call Preferences**, tick **Do not disturb**, **Quiet hours** or **Hide my last seen**.

Each change is saved at once and follows you to every device.

[Watch: your call preferences](video:set1-settings-admin@06:34)

### Erase a Person's Call Records {#set-calls-erase needs="MOD-70 edit"}

1. Open [Settings & Admin · Calls](/settings/calls).
2. Under **Erase a Person's Call Records**, find the person in **Person**.
3. Press **Erase call records** and confirm.

> **Important:** Erased call records cannot be brought back.

## Module Catalogue {#set-catalogue screen=/settings/catalogue}

Module Catalogue lists every module of Praxis and whether it is on for your company. Only Praxis switches
a module on or off.

![The Module Catalogue tab](shot:set-catalogue)

| Part | What it is |
|---|---|
| The counts | **Modules**, **On** and **Off** |
| The groups | **All Groups**, or one ribbon group: **Configure**, **Empower**, **Engage**, **Fulfil**, **Monitor** or **Transact** |
| The search box | Finds a module by its code, name or group |
| The table | **Module** (its code, such as `MOD-27`), **Name**, **Group** and **Status**, **On** or **Off** |
| **Roles** | Opens [Control · Roles](/control/roles), where the modules are given to roles |

A module that is off is hidden everywhere: the ribbon, the tabs, links on other screens, Ctrl+K, the Control
Tower, Praxis AI and the Help Center. Its address opens a page saying it is switched off for your company.

Whether a person can open a module that is on is decided by their role, in
[Control · Roles](/control/roles).

[Watch: the Module Catalogue](video:set1-settings-admin@06:59)

#### Related

- [Control · Roles](/control/roles)
- [Master Data · Corporate Entities](/master/corporate-entities)
- [My Appearance](#ws-my-appearance)

```shot set-appearance
open: /settings/appearance
as: josiane
device: both
marks:
  1: textbox "Display Name" | The name across the app and on the sign-in page
  2: text "Theme Mode" | The look for people who have not picked their own
  3: text "Colours" | The brand colours
  4: button "Save Changes" | Saves the look for everyone
```

```shot set-login
open: /settings/login
as: josiane
device: desktop
marks:
  1: textbox "Headline" | The words on the sign-in page
  2: text "Layout" | Centred, or beside your picture
  3: text "Background Image" | The picture behind the form
  4: button "Save Changes" | Saves the sign-in page
```

```shot set-pwa
open: /settings/pwa
as: josiane
device: desktop
marks:
  1: tab "Icon" | The app's icon and how phones crop it
  2: tab "Splash" | The launch screen
  3: text "Show the Maskable Safe Zone" | The part every phone keeps
  4: button "Save Changes" | Saves the installed app
```

```shot set-website
open: /settings/website
as: josiane
device: desktop
marks:
  1: text "Home" | A page, and whether it is published
  2: text "Same in Test and Live." | One website for TEST and LIVE
  3: link "Wording" | Words several pages share
```

```shot set-website-phone
open: /settings/website
as: josiane
device: phone
marks:
  1: combobox "Section" | The website's sections, in one list
  2: text "Home" | A page, and whether it is published
```

```shot set-website-page
open: /settings/website/pages/home
as: josiane
device: desktop
marks:
  1: button "Publish" | Puts your words live
  2: text "Photographs" | The page's photograph and its description
  3: textbox "Description (English)" | Describes the photograph for people who cannot see it
  4: button "Save" | Saves the card
```

```shot set-numbering
open: /settings/numbering
as: josiane
device: desktop
marks:
  1: combobox "Document Type" | The document you number
  2: textbox "Code" | Printed after the company's prefix
  3: text "Next Number" | How each company's next number reads
  4: button "Save Scheme" | Saves the numbering
```

```shot set-signature-boxes
open: /settings/numbering?tab=signatures
as: josiane
device: desktop
marks:
  1: button "Signatures" | The signature boxes of every paper
  2: :text("Our Signature"):visible | Your company's box
  3: :text("Others Who Sign"):visible | The client's or the supplier's box
```

```shot set-templates
open: /settings/document-templates
as: josiane
device: desktop
marks:
  1: combobox "Document" | The document you shape
  2: combobox "Preview as entity" | All companies, or one
  3: text "Sections" | What prints, and what does not
  4: button "Generate PDF" | Downloads the preview
```

```shot set-calls
open: /settings/calls
as: josiane
device: desktop
marks:
  1: text "Call Screen" | How a call looks for everyone
  2: text "Yard Noise Filter" | The stronger noise filter
  3: button "Follow the Company" | Your own choice
```

```shot set-catalogue
open: /settings/catalogue
as: josiane
device: desktop
marks:
  1: textbox "Search modules" | Finds a module
  2: text "Status" | On or off for your company
  3: button "Roles" | Who may open each module
```
