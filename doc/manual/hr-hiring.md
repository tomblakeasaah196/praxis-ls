---
title: People & HR · Hiring and Training
area: hr
summary: Finding people and helping them do the job well: vacancies and the careers page, candidates, interviews and hiring, the talent pool, training sessions, written procedures, the first weeks of a new colleague, and who could take over a key role.
covers: client/src/features/hr/vacancy.tsx, client/src/features/hr/vacancy-wizard.tsx, client/src/features/hr/vacancy-editor.tsx, client/src/features/hr/candidates-list.tsx, client/src/features/hr/candidate-page.tsx, client/src/features/hr/candidate, client/src/features/hr/applicant-drawer.tsx, client/src/features/hr/talent-pool.tsx, client/src/features/hr/consider-dialog.tsx, client/src/features/hr/trainings.tsx, client/src/features/hr/training-session-page.tsx, client/src/features/hr/sops.tsx, client/src/features/hr/procedure-page.tsx, client/src/features/hr/procedure-forms.tsx, client/src/features/hr/procedure-words.ts, client/src/features/hr/onboarding.tsx, client/src/features/hr/succession.tsx, src/modules/hr/vacancy, src/modules/hr/candidate, src/modules/hr/careers, src/modules/hr/talent_pool, src/modules/hr/training, src/modules/hr/sop_onboarding, src/modules/hr/onboarding, src/modules/hr/succession
---

This chapter follows a person from the advert they answer to the day they know the job. **Recruitment**
holds your vacancies and everybody who applied. **Training & SOPs** holds the training sessions, your
company's written procedures and the list of things to do for a new colleague.

What an employee sees of their own training is in [My HR](#ws-my-hr-trainings). Once somebody is hired,
their record and their contract are in [Your People](#people-employees). A word you do not know, such as stage,
panel or requirement, is in [Words About Hiring and Training](#hiring-words).

## Who Can Do What {#hiring-access}

These are the roles a new company starts with. Your company can change them in
[Control · Roles](/control/roles).

| Role | Opens | Can change |
|---|---|---|
| CEO | Everything on these pages | Everything |
| Human Resources | Everything on these pages | Everything: publish a role, hire, end a session, write a procedure and make its PDF, set the checklists for new colleagues |
| Super Admin, Management, Finance | Everything on these pages | Nothing here: they see |
| Every other role | Only their own training, in **My HR** | Nothing here. A colleague can be shown one candidate for 14 days ([Ask a Colleague](#hiring-candidate-note)) |

Whoever may approve on a page also sees **Record Details** at the end of each role, candidate, session,
procedure and checklist: who created it, who changed it last, and when.

> **Important:** Writing to a candidate also needs the right to send mail, which is given apart. The
> Human Resources role has it, with the [Mail](/comms/mail) screen. HR still reads only the mailboxes it is given
> access to. For a role without it, under **Mail** in [Control · Roles](/control/roles), the **Email** and
> **Email Invite** buttons and the **Mail** tab are not drawn. Before you write your first email,
> [connect your mailbox](#sc-setup-mine). Until then, call the candidate and tell them yourself.

## From the Advert to the First Day {#hiring-path needs="MOD-11 view"}

Everything you do to bring in one new person, in order: a driver who starts on Monday, for example.

| Step | What to do | Who does it, in a new company | Who is told |
|---|---|---|---|
| 1 | [Create the vacancy](#hiring-vacancy-new), and [check the advert](#hiring-vacancy-edit) | HR | Nobody |
| 2 | [Open it, then publish it](#hiring-publish) | HR | People who asked your website for job alerts |
| 3 | Read the applications, and [move the good ones along](#hiring-stages) | HR | Nobody |
| 4 | [Book an interview](#hiring-interview), and send the invitation | HR | The panel by itself. The candidate by the email you send |
| 5 | [Give a verdict](#hiring-verdict) | Each member of the panel | Everybody who can open Recruitment |
| 6 | [Write with an offer](#hiring-email), from the template *Job offer* | HR | The candidate, by your email |
| 7 | [Hire them](#hiring-hire) | HR | Nobody: tell your colleagues yourself |
| 8 | [Fill in their record](#people-edit) and [set their pay](#people-pay). The contract is written from both | HR | Nobody |
| 9 | [Prepare the contract](#people-contract-new) and have it signed | HR, then the two people who sign | The new colleague by email, when you press **Send for Signature**. Ask whoever signs for the company yourself |
| 10 | [Ask for their papers](#people-papers-request) | HR | The new colleague, by email |
| 11 | [Give them a login](#ctl-user-new) | The CEO | The new colleague, by email |
| 12 | [Close the role](#hiring-vacancy-close), or it keeps taking applications | HR | Nobody |
| 13 | [Follow their checklist](#hiring-checklist) | HR, with whoever does each step | Nobody: ask each person yourself |

On the first day their record becomes **Active** by itself. The checklist stays open until its last step, which can be
the end of their trial period, months later. That is normal.

> **Tip:** Practising in TEST? Logins are made in LIVE only, and no email leaves TEST.

## Words About Hiring and Training {#hiring-words needs="MOD-11 view or MOD-18 view"}

| Word | What it is |
|---|---|
| Vacancy, role | A job you want to fill. The screens use both words |
| Advert | The text a candidate reads |
| Careers page | The page of your website that shows your open jobs |
| Open application | A CV sent from your website with no job chosen |
| Stage | How far a candidate has got, from **Applied** to **Hired** |
| AI match | A mark out of 100 from Praxis AI, which compares the candidate with the advert. It decides nothing |
| Panel | The colleagues who meet the candidate |
| Scorecard | The same questions for every candidate, each marked out of five |
| Talent pool | The people to contact again another time |
| Probation | The trial period at the start of a job, in months |
| Session | One training, on one day |
| Requirement | A rule that says who must hold a qualification, and for how long it counts |
| Pass | The proof that one person holds a qualification. Coming to the session gives it |
| Facilitator | The person who gives the training |
| Minutes | The written summary of what was said |
| Procedure, SOP | The written way your company does something. SOP is short for standard operating procedure |
| In force | The version to follow today |
| Onboarding | The first weeks of a new colleague |
| Template, checklist | The model list you write once, and one person's own list made from it |
| Incumbent, successor | The person who holds a job today, and the person who could take it over |

## Recruitment {#hiring-recruitment screen=/hr/recruitment}

Recruitment opens on the **Board**. Your vacancies are on the left. The one you pick opens on the right,
with one column for each stage and a card for each candidate. Bringing somebody in for the first time? Follow
[From the Advert to the First Day](#hiring-path). A word you do not know is in
[Words About Hiring and Training](#hiring-words).

![The board of an open role](shot:hiring-board)

| Part | What it does |
|---|---|
| **Board**, **Candidates**, **Talent Pool** | The three views of the page: role by role, everybody who applied, and people to come back to |
| **New Vacancy** | Starts a role ([Create a Vacancy](#hiring-vacancy-new)) |
| **Email Templates** | The wording your emails to candidates start from ([Change the Email Templates](#hiring-templates)) |
| The filters above the list | **All**, **Drafts**, **Open**, **Published**, **Paused**, **Closed**, each with its number |
| **Sort by** | The order of the roles: the newest first, by title, or by the day each was last changed |

On a phone, no role is open at first: press one in the list and it fills the screen. The columns of the board slide
from side to side.

A role is always in one of these states:

| State | What it means |
|---|---|
| **Draft** | Being written. Nobody outside sees it |
| **Open** | You are hiring. Candidates can be added by hand, and the role can go on the careers page |
| **Paused** | On hold. The careers link is kept but takes no application |
| **Closed** | Over. A closed role cannot be reopened: create a new one |

A candidate is always at one of these stages:

| Stage | What it means |
|---|---|
| **Applied** | Their application has arrived |
| **Shortlisted** | You want to know more |
| **Interviewed** | They were met. Praxis moves them here by itself when an interview is marked held or somebody gives their verdict |
| **Hired** | Their employee record exists |
| **Rejected** | Not for this role. They can still be found in the talent pool |
| **Talent Pool** | Not this role, but worth keeping |

### Create a Vacancy {#hiring-vacancy-new needs="MOD-11 create"}

Praxis asks you a few questions and writes the advert from your answers.

1. Open [People & HR · Recruitment](/hr/recruitment).
2. Press **New Vacancy**. ![The first question of a new vacancy](shot:hiring-vacancy-new)
3. Answer each question, then press **Next**. On the long questions you can also hold the microphone and speak. The
   questions are about the company that is hiring, the role, the department, how many people, how they
   work, where, the pay, and what matters most. Two more come at the end, about this role in particular.
4. Press **Draft the Whole Vacancy with AI**.

The advert opens for you to check. It is saved as a draft, and nothing is published.

**Skip** leaves a question unanswered. If you leave the pay blank, Praxis AI proposes a range: check it
before you publish. **Skip the Questions and Use a Blank Form** asks only for the title, the company, the
department and a line of description, and leaves the advert for you to write.

[Watch: creating a role](video:emp2-hiring-and-training@00:30)

### Check and Change the Advert {#hiring-vacancy-edit needs="MOD-11 edit"}

1. Pick the role on the left.
2. Press **Review Draft**. On a role that is already open, the button is **Edit Advert**. ![A draft advert](shot:hiring-vacancy-edit)
3. Correct what is wrong:

   | Field | What to enter | Required |
   |---|---|---|
   | **Title** | The job, as a candidate would search for it: `Heavy Goods Driver` | Yes |
   | **Company** | Who is hiring. Its name is in every email to the candidates, and it sets the currency of the pay | When you have several companies |
   | **Careers Photo** | A wide picture for the careers page. Say where it came from | No |
   | **Department** | From your organisation chart. The person hired starts there | No |
   | **Employment Type**, **Work Mode**, **Working Hours** | How they will work | No |
   | **Probation** | In months. It goes on the record of the person hired | No |
   | **Days On-Site**, **Days Off-Site**, **Days Off** | The days of the week, such as five on site and two off | No |
   | **Find a City** | Fills **City**, **State / Region** and **Country** together | No |
   | **Positions** | How many people you want | No |
   | **Target Start Date** | The first day you hope for. It is proposed again when you hire | No |
   | **Minimum Experience**, **Skills** | What the AI compares each candidate with | No |
   | **Salary From**, **Salary To** | The pay for a month | No |
   | **Keep the salary confidential** | The range stays inside Praxis and is not on the careers page | No |
   | **Require from Applicants** | Tick what nobody may apply without: a covering note, a portfolio link | No |
   | **Closing Date** | The last day the careers page takes an application | No |
   | **Advert** | The text candidates read. It looks here as it will look there | No |

4. Press **Save**.

> **Important:** Read an advert the AI wrote as you would read a colleague's. **Drafted by Praxis AI** at
> the top reminds you, and **Written without AI** says the AI could not be reached and the text was made
> from your answers alone. Its last line then says so to you, not to the candidate: delete that line before you
> publish.

### Open and Publish a Role {#hiring-publish needs="MOD-11 approve"}

Opening a role says you are hiring. Publishing it puts it on your careers page, for anyone to see. Opening and
pausing take the right to edit. Publishing and closing take the right to approve. The CEO and Human Resources have
both. An open role cannot go back to being a draft.

1. Pick the role, then press **Open**. The role is **Open**, and nobody outside sees it yet.
2. Press **Publish to Careers**. The role is on your careers page at once, and its own link appears under
   its name.
3. Press **Copy Link** to share it on LinkedIn, by WhatsApp or by email.

People who asked your website for job alerts get one email a day with the new roles.

**Unpublish** takes the role off the careers page. The link stops working at once, and publishing again
makes a different one, so anyone holding the old link can no longer apply. To stop for a few days, use
**Pause** instead: the same link works again when you reopen the role.

Whether your careers page takes a CV with no role attached, and whether it offers job alerts, is set on
the Careers page of your website ([Website Pages](#set-website)).

> **Tip:** In TEST the button is **Publish to Careers (Test)**. The advert carries a TEST mark, is not on
> your careers page, and an application sent from it stays in TEST with no email.

[Watch: opening and publishing a role](video:emp2-hiring-and-training@00:51)

### What Happens When Somebody Applies {#hiring-apply}

- The person sees a reference on the page, and gets one email: we received your application. It is in the
  language they applied in. It is the only email Praxis sends to a candidate by itself: everything after
  it is written and sent by a person.
- Everybody who can open Recruitment is told, with a link to the candidate.
- The candidate is on the board under **Applied**, with a first score. A `~` before the score means it is
  an estimate, made from what they typed. The CV has not been read.

The wording of that email is the first of your [email templates](#hiring-templates).

### Add an Applicant by Hand {#hiring-applicant-add needs="MOD-11 edit"}

For somebody who brought their CV to the desk, or was recommended by a colleague.

1. Pick the role, then press **Add Applicant**.
2. Enter their **Full Name**, and what you know: **Email**, **Phone**, **Source**, **Years of
   Experience**, **Skills**. Without an email address you cannot write to them from Praxis.
3. Add their **CV**: a PDF, a Word file or a photo, up to 8 MB.
4. Press **Add**.

They are on the board under **Applied**. No email is sent to them. Everybody who can open Recruitment is told.

A candidate cannot be deleted. A wrong name, email or phone is corrected on their page, with
**Edit Contact Details**.

### Move a Candidate Along {#hiring-stages needs="MOD-11 edit"}

1. On the board, find the candidate's card.
2. Press the button that names the next stage, such as `Move to Shortlisted`. **Reject** and **Pool**
   put them aside.
3. To bring back somebody you put aside, press **Reopen** on their card. They go back to **Applied**.

Nobody is told when a candidate changes stage, not even when you reject them. If you want them to know, [write to
them](#hiring-email). Moved to the wrong stage? Move them again.

Pressing a card's name opens the [candidate's page](#hiring-candidate), where the same stages are in a
list at the top.

[Watch: sorting the candidates](video:emp2-hiring-and-training@01:10)

### Let the AI Read the Applications {#hiring-score needs="MOD-11 edit"}

The first score only compares what the candidate typed with what the role asks. Praxis AI can read the CV
as well, a PDF, a Word file or a photo.

1. Press **Scoring Criteria** on the role to add what the advert does not say, such as `Night driving at
   the port`, with a weight and a word of guidance. This step is optional.
2. Open a candidate and press **Score with AI**. To read everybody on the role again, press **Re-score All
   with AI** on the board: Praxis says how many it will read and how long it will take, and you can leave
   the page while it works.

The candidate's page then says how far they match, the reasons, and whether the CV was read. The score is
a way to decide whom to read first. It rejects nobody, and it is not told to the candidate.

> **Tip:** Changed the advert or the criteria? The scores you have do not move by themselves. Score again.

[Watch: what the AI's score is for](video:emp2-hiring-and-training@01:38)

### Pause, Close or Delete a Role {#hiring-vacancy-close needs="MOD-11 edit"}

1. Pick the role.
2. Press what you want:

   | Button | What happens |
   |---|---|
   | **Pause** | The careers link stops taking applications until you press **Open** again |
   | **Close** | Praxis asks first: the role is over for good, and nobody else can apply or be added. Its candidates stay in **Candidates** |
   | **Delete Permanently** | For a draft, or a role nobody applied to. It is gone, and it cannot be brought back. Applicants you had added to a draft by hand are deleted with it |

When everyone you planned to hire is hired, a line on the role says **All positions are filled**. It keeps
taking applications until you press **Close the Role**.

Once its **Closing Date** has passed, a role is still **Open** here, but the board says **Closed to
Applications** and the careers page takes no more. Move the date in **Edit Advert** to take more.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Open the vacancy before publishing it to the careers page | The role is still a draft, or paused | Press **Open** first |
| This role is closed, and a closed role cannot be reopened. Create a new role instead. | Closing is for good | Press **New Vacancy** |
| Choose the company that is hiring. | You have several companies and the role names none | Set **Company** in the advert |
| *Name* is already on this role with that email address. | The same person was added or applied before | Open the candidate already there |
| This vacancy has *4* applicants, so it can only be closed. | People applied, and their applications are kept | Press **Close** |
| There is nobody left to score on this role: every candidate is hired or rejected. | Only people still in the running are read again | Nothing to do |
| The AI didn't return a usable assessment. The previous score has been kept. Try again shortly. | Praxis AI could not answer | Try again later. The score has not changed |

#### Related

- [Candidates](#hiring-candidates): everybody who applied, on every role.
- [Talent Pool](#hiring-pool): the people worth coming back to.
- [Organisation](#people-organisation): the departments a role can be in.

## Candidates {#hiring-candidates screen=/hr/recruitment?view=list}

**Candidates** lists everybody who ever applied, on every role, the newest first. Use it to find a person
when you do not remember the role, or to sort many applications at once.

![The candidates of every role](shot:hiring-candidates)

- **Role**, **Stage** and the search box narrow the list. The search looks in the name, the email, the
  phone and the skills.
- **Sort by** opens on the newest. It can also put first the best **AI Match**, the best **Scorecard** or the
  next interview, or go by name. Pressing the heading of a column does the same.
- Pressing a line opens the candidate's page.
- **Columns** chooses what the list shows, and **Clear Filters** shows everybody again.

### Move Several Candidates at Once {#hiring-candidates-bulk needs="MOD-11 edit"}

1. Open [Recruitment · Candidates](/hr/recruitment?view=list).
2. Tick the candidates.
3. Press **Shortlist**, **Mark Interviewed**, **Talent Pool** or **Reject** in the bar that appears.

**Reject** asks you first. Nobody is told. Somebody already hired is left as they are, and hiring is
done one person at a time, from their page. On a phone there are no boxes to tick: move each person from their page.

## A Candidate's Page {#hiring-candidate}

Everything about one person who applied is on one page: their CV on the left, and what your team thinks,
wrote and planned on the right. On a phone, the CV is a tab like the others. Open the page from a card on the board
or a line in **Candidates**.

![A candidate, their CV and what the team thinks](shot:hiring-candidate)

| Part | What it does |
|---|---|
| The stage | Moves them ([Move a Candidate Along](#hiring-stages)) |
| **Email** | Writes to them ([Write to a Candidate](#hiring-email)) |
| **Score with AI** | Reads their CV against the role |
| **Schedule Interview** | Books an interview ([Schedule an Interview](#hiring-interview)) |
| **More actions** | **Edit Contact Details**, **Request Documents**, **Add Note**, **Set Follow-Up** |
| The five figures | How far they match the role, their scorecard, what the panel said, the next interview, and their documents |
| **Overview** | Who they are, their covering note, the AI's assessment and the interview scorecard |
| **Notes**, **Interviews**, **Mail**, **Documents** | What your team wrote, met, sent and received |
| **Timeline** | Everything that happened, with its day and who did it |

**Set Follow-Up** reminds only you, on the day you choose. Your reminder is under **My Follow-Ups**.

[Watch: a candidate's page](video:emp2-hiring-and-training@01:51)

### Schedule an Interview {#hiring-interview needs="MOD-11 edit"}

1. On the candidate's page, press **Schedule Interview**. ![Booking an interview](shot:hiring-interview)
2. Enter when it **Starts** and its **Length**.
3. Choose the **Format**. **In Person** asks **Where**, and **Video Call** needs the **Meeting Link**.
4. Tick the colleagues on the **Panel**. You are ticked already.
5. Press **Schedule**.

Each member of the panel is told, the interview is in their calendar, and they are reminded an hour before. The
candidate is not told yet. If you can send mail, the invitation opens next, already filled in: read it and send it.
If you closed it, press **Email Invite** in the **Interviews** tab.

The panel cannot be changed afterwards. To change it, cancel the interview and book another.

To change it, open the **Interviews** tab:

| Button | What happens |
|---|---|
| **Reschedule** | The calendars and the reminder move, and the panel is told. The candidate is not: press **Email Invite** to send them the new time, or ask a colleague who can send mail |
| **Cancel Interview** | It leaves the panel's calendars, and they are told. Write to the candidate yourself |
| **Mark Held** | The interview took place. The candidate moves to **Interviewed** by themselves. You see it once the time of the interview has passed |

[Watch: booking an interview](video:emp2-hiring-and-training@02:35)

### Give Your Verdict After an Interview {#hiring-verdict needs="MOD-11 edit"}

1. On the candidate's page, open **Interviews**. ![An interview and the panel's verdict](shot:hiring-verdict)
   You are on the panel and the invitation only opened your calendar? Find the candidate in
   [Candidates](/hr/recruitment?view=list).
2. Under **Add Your Feedback**, give your stars and choose **Hire**, **Unsure** or **No Hire**. Your answer is an
   opinion: **Hire** here hires nobody.
3. Write what stood out.
4. Press **Save Feedback**.

Each member of the panel gives their own, and can change it. The top of the page counts them, such as `1 of 1 Hire`.
The panel
and everyone who can open Recruitment are told that somebody gave their feedback, but not what it says, so
that the others make up their own minds.

The **Interview Scorecard**, in **Overview**, is different: the same questions for every candidate of the
role, each marked out of five, so that their marks can be compared. **Draft with AI** writes the questions
from the advert. **Redraft with AI** replaces them, but never a question on which somebody has already been
marked.

[Watch: your verdict after an interview](video:emp2-hiring-and-training@02:17)

### Ask for Documents {#hiring-documents needs="MOD-11 edit"}

The candidate gets a private link, and sends their papers without an account.

1. On the candidate's page, open **More actions** and press **Request Documents**. ![Asking a candidate for documents](shot:hiring-documents)
2. Tick what you need. Under **Anything Else**, type what is not in the list, separated by commas.
3. Set **Due By**, and the language of the email. It is not asked when your company's staff papers are in
   one language only.
4. Press **Continue to Email**, read the email and send it. Somebody you put under **Cc** opens the same link,
   and can send the papers too.

If you cannot send mail, the button reads **Create Link**. Press it, then **Copy**, and send the link to
the candidate yourself, by WhatsApp for example. It is shown only once, so copy it before you press **Done**.

Each paper is in the **Documents** tab as soon as it arrives, marked **From Candidate**. When the last one
is in, you are told. The link stops working a week after the due date, or three weeks after you asked when
you set no date.

You can also bring papers in yourself, with **Add a Document** in the same tab.

[Watch: asking a candidate for papers](video:emp2-hiring-and-training@02:24)

### Write to a Candidate {#hiring-email needs="MOD-72 create"}

1. On the candidate's page, press **Email**. The candidate must have an email address: add it with
   **Edit Contact Details** if it is missing.
2. Under **Start From**, choose the kind of email, such as an interview invitation or a job offer, and its
   **Language**. It opens on the language they applied in, and is not asked when your company's staff papers
   are in one language only.
3. Press **Open Composer**. The email is written, with their name, the role and the company.
4. Read it, change what you want, choose the mailbox, and send it.

What you sent and what they answered is in the **Mail** tab, for the mailboxes you can read.

There is no stage for an offer. Send it with the template *Job offer*, wait for the answer, then
[hire them](#hiring-hire). When the answer is no, [reject them](#hiring-stages) and write with *Not moving forward*:
Praxis tells nobody by itself.

### Ask a Colleague {#hiring-candidate-note needs="MOD-11 edit"}

1. On the candidate's page, open **Notes**.
2. Write your note. To ask somebody, type `@` and choose them.
3. Press **Add Note**.

Everyone who can open Recruitment gets a notification with your words, and so do the panel and anyone who
wrote a note before. The colleague you named gets an email too, with a link to the candidate. If they cannot normally open Recruitment, they can see this
candidate, and nobody else, for 14 days. **Shared With** lists who has that access, and **End Access**
stops it sooner. The candidate never sees a note.

### Hire Somebody {#hiring-hire needs="MOD-11 edit"}

1. On the candidate's page, choose **Hired** in the list of stages. On the board, press **Hire…** on their
   card. ![Hiring a candidate](shot:hiring-hire)
2. Check the **Start Date**. It is already filled in when the role has a target date. It is required, because their
   leave, their pay and their checklist count from it: while it is empty, **Hire** stays grey.
3. Check the **Job Title** and the **Contract Type**. If the role names no company, choose it.
4. Press **Hire**.

Praxis then does four things:

- It creates their employee record in [Employees](#people-employees), with their name, contact details,
  department, probation and a staff number.
- If the start date is ahead, they are **Pending**, and become **Active** by themselves that day.
- It makes their onboarding checklist, dated from the start date, when a template fits them
  ([Onboarding](#hiring-onboarding)). If none does, the window says **No onboarding checklist was made**: make one
  yourself with [New Checklist](#hiring-checklist). In a new company this happens until you activate a template.
- It says when the person already had an employee record, and keeps that one, so nobody is counted twice. If they
  worked for you before and left, [bring them back](#people-return).

You have finished here when the window says that the person is hired. Praxis does not tell anybody, does not write the
contract, does not ask for the papers, does not create a login, and does not copy the CV to their record. These are
yours to do next, from **Open the Employee Record**:

1. [Fill in their record](#people-edit): a line at the top counts the facts that their contract still needs, and
   **Fill Them In** opens them. For somebody who will drive, tick **This person drives**, so that their licence is
   asked for.
2. [Set their pay](#people-pay).
3. [Prepare their contract](#people-contract-new). It is written from the two steps before, and it can be signed
   before the first day.
4. [Ask for their papers](#people-papers-request).
5. Ask whoever manages users to [give them a login](#ctl-user-new).
6. [Close the role](#hiring-vacancy-close) when nobody else is needed.

Hired the wrong person? On the role's board, press **Take Out of Hired** on their card: they go back to
**Interviewed**.

> **Important:** Taking somebody back out of **Hired** does not delete their employee record. If they are
> not joining after all, [end their employment](#people-end) from their record too.

[Watch: hiring somebody](video:emp2-hiring-and-training@03:01)

### Change the Email Templates {#hiring-templates needs="MOD-11 edit"}

1. Open [People & HR · Recruitment](/hr/recruitment) and press **Email Templates**. ![The email templates](shot:hiring-templates)
2. Choose the **Template** and the **Language**.
3. Change the **Subject** and the **Body**. The words in double braces, such as `{{first_name}}`, are
   filled in for each candidate. **Insert a Field** adds one.
4. Press **Save Template**.

| Template | When it is used |
|---|---|
| Application received | Sent by itself to everybody who applies on your careers page |
| Interview invitation | Offered after you book an interview |
| Document request | Opened by **Request Documents** |
| Not moving forward | When you say no |
| Job offer | When you say yes. The contract itself is sent from [Contracts](#people-contracts) |
| Blank email | Everything else |

**Restore Default** brings back the wording Praxis came with, for that template and that language only.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Choose the start date before you hire. The candidate's page asks for it. | Nobody can be hired without a first day | Enter the **Start Date** |
| Add the meeting link for a video interview | A video call needs its link | Paste it in **Meeting Link** |
| This interview has already been held. Schedule a new one instead. | A held interview is a record | Press **Schedule Interview** |
| Only the person who wrote a note can edit it. | A note is signed by its author | Add your own |
| This score has not read the CV, or Scored without the CV | The AI has not read it yet, was unavailable, or could not read the file. The line under it says which | Press **Score with AI**, or open the CV yourself |
| They worked here before and that record is closed. Open it and bring them back into service. | You hired somebody who had left | [Bring them back](#people-return) from their record |
| This link is no longer active. Please contact the recruiter who sent it. | What a candidate sees after the link has ended or was cancelled | Ask for the documents again |

#### Related

- [Employees](#people-employees): the record of the person you hired.
- [Contracts](#people-contracts): their contract, prepared and signed before the first day.
- [Calendar](#ws-calendar): where the panel finds its interviews.

## Talent Pool {#hiring-pool screen=/hr/recruitment?view=pool}

The talent pool holds the people worth coming back to: those who applied before and were not hired, and
those you met another way.

![The talent pool](shot:hiring-pool)

- **Past Applicants** is filled by itself: everybody **Rejected** or put in **Talent Pool**, and everybody
  who sent a CV with no role from your careers page. Somebody hired since is no longer in it.
- **Added by Hand** holds the people you add yourself.

Each list has its own search and its own **Sort by**.

[Watch: the talent pool](video:emp2-hiring-and-training@03:30)

### Add Somebody to the Pool {#hiring-pool-add needs="MOD-19 create"}

1. Open [Recruitment · Talent Pool](/hr/recruitment?view=pool).
2. Beside **Added by Hand**, press **Add Candidate**.
3. Enter their **Full Name**, and their **Email** so that you can write to them later. **Skills** is what
   you will search by.
4. Press **Add**.

The three dots on a line hold **Edit**, which corrects the entry, and **Remove**, which takes it off this
list. A role they were already put forward for keeps them.

### Put Somebody Forward for a Role {#hiring-consider needs="MOD-11 edit"}

1. Find the person, in either list, and press **Consider**.
2. Choose the role under **Vacancy**.
3. Press **Put Forward**.

They are on that role's board under **Applied**, with their CV, their skills and their contact details.
Their old score does not follow, because it was measured against another job. If they are on that role
already, Praxis says so and adds nothing.

[Watch: putting somebody forward](video:emp2-hiring-and-training@03:37)

## Trainings {#hiring-trainings screen=/hr/training}

Training & SOPs has four views: **Trainings**, **Procedures**, **Onboarding** and **House Rules**.
**Trainings** opens first. **Sessions** lists every session, past and to come. The totals above the list,
**Scheduled**, **Live**, **Done** and **Cancelled**, show only those when you press them. Press a session to
open it: everything is done on its page. **Who Is Current** says who holds a qualification today, and who is
about to lose it.

![The training sessions](shot:hiring-trainings)

Two words matter here:

- A **session** is one training, on one day, with the people booked on it.
- A **requirement** is a rule: who must hold a qualification, and for how long a pass counts. A session can
  give one.

### Set What Your Staff Must Hold {#hiring-requirement needs="MOD-18 create"}

Do this once for each qualification, before you schedule the training that gives it.

1. Open [People & HR · Training & SOPs](/hr/training) and press **Who Is Current**.
2. Press **New Requirement**.
3. Enter its **Title**, such as `Forklift Safety`.
4. Choose the **Department** and the **Role** it covers, or leave both to cover everybody.
5. Under **Valid for (Months)**, enter how long a pass counts. Leave it blank for one that never lapses.
6. Under **Warn (Days Before)**, enter how early you want to know that a pass is running out.
7. Press **Create**.

**Edit** corrects a requirement. **Turn Off** stops asking for it: what people passed stays on record, and
**Turn On** brings it back. Praxis sends no reminder when a pass runs out: open **Who Is Current** each month.

### Schedule a Training {#hiring-training-new needs="MOD-18 create"}

1. Open [People & HR · Training & SOPs](/hr/training).
2. Press **Schedule Training**. ![Scheduling a training](shot:hiring-training-new)
3. Fill the form:

   | Field | What to enter | Required |
   |---|---|---|
   | **Title** | What people will see in their calendar | Yes |
   | **Starts**, **Ends** | The day and the time | No, but nobody's calendar can hold it without |
   | **Mode** | **In Person** needs a **Location**. **Online** needs a **Join Link**. **Hybrid** needs both | Yes |
   | **Capacity** | The number of places. Nobody can be booked past it | No |
   | **Facilitator** | Who gives it, a colleague or somebody from outside. It is only a name: Praxis does not tell them | No |
   | **Satisfies Requirement** | The qualification it gives. Everybody who came holds it from that day | No |
   | **Description** | What it covers | No |

4. Press **Schedule**. The session opens. Nobody is told yet: [book people on it](#hiring-training-book) next.

[Watch: scheduling a training](video:emp2-hiring-and-training@03:58)

### Book People on a Session {#hiring-training-book needs="MOD-18 edit"}

1. Open the session.
2. Under **Participants**, find a person by name or job title and add them. To book many at once, choose
   a **Department** or a **Role** under **Book a Department or Role**, then press **Book**.

Each person who has a login is told, and finds the session in **My HR**. If it has a start date, it is in their
calendar too. Tell the others yourself. **Remove** frees a place while the session has not ended.

To move a session that is still **Scheduled**, press the pencil, **Edit**. To call one off, press the three
dots, then **Cancel Session**. The people booked are told again when the time, the place or the link changes, and
when you cancel. Their calendar follows. A cancelled session cannot be brought back: schedule another.

### Say Who Came {#hiring-attendance needs="MOD-18 edit"}

Human Resources or the CEO ticks who came: the trainer tells them. Nothing is counted by itself.

1. Open the session.
2. Press **Start Session** when it begins. This is optional.
3. Beside each person who came, press **Mark Attended**. **Undo** corrects a mistake. ![A session, and who came](shot:hiring-session)
4. Press **End Session**. If you never started it here, **End Session** is behind the three dots until its time
   has passed, and Praxis asks when it took place.

What this changes:

- A pass counts from the day of the session, not the day you ticked it. **Valid Until** shows its end.
- A person you did not tick stays **Not Marked**. Praxis does not call them absent.
- You can still tick somebody after the session has ended.

Nobody is told when you tick or end. Ending is final: nobody can be booked or removed any more.

Ending or cancelling a session takes the right to approve, which the CEO and Human Resources have.

[Watch: saying who came, on a phone](video:emp2-hiring-and-training@04:14)

### Keep the Minutes {#hiring-minutes needs="MOD-18 edit"}

1. Open the session.
2. Under **Notes & Minutes**, type a note and press **Add**. The people booked and anyone who wrote
   a note before are told, when they can open this page. To reach another colleague, or the trainer, type `@` and
   choose their name. Or press **Record Meeting** just before the
   session starts, and **Stop Recording** when it ends: what is said is written down as you go.
3. Press **Draft Minutes with AI**. When the session ends, this is done by itself.

If Praxis AI cannot be reached, your notes are filed as they are.

### See Who Is Current {#hiring-current}

1. Open [People & HR · Training & SOPs](/hr/training) and press **Who Is Current**. ![Who holds the forklift qualification](shot:hiring-current)
2. Choose the **Requirement**.

| Status | What it means |
|---|---|
| **Current** | They passed, and the pass still counts |
| **Expiring** | It runs out within the days you set. Book them on the next session |
| **Expired** | It has run out |
| **Never Held** | The rule covers them, and they never passed |

[Watch: who is up to date](video:emp2-hiring-and-training@04:30)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| This session has not started yet, so nobody can be marked as attended. | Its day has not come | Wait, or correct its date |
| This session is full (*12* places). | Every place is taken | Raise the **Capacity**, or schedule another |
| This session is over, so its roster is a record and cannot be changed. | Nobody can be removed once a session has ended | Nothing to do |
| This person is marked attended. Untick attended first if that was the mistake. | Somebody who came cannot be removed | Press **Undo** first |
| An online session needs a join link. | People must know how to reach it | Paste it in **Join Link** |
| No notes or recording have been captured for this session yet. | There is nothing to make minutes from | Add a note first |

#### Related

- [Trainings, in My HR](#ws-my-hr-trainings): what each person sees of their own trainings.

## Procedures {#hiring-procedures screen=/hr/training?view=procedures}

A procedure says how your company does something: receiving a container, handing over a vehicle. Praxis
keeps every one of them in one list, with its number, its category and its version. The totals above the list,
**Active**, **Not Written Yet** and **Archived**, show only those when you press them. Press a procedure to open
its page: its text, its earlier versions, and everything you can do to it.

Praxis tells nobody when a procedure is written, changed or archived, and nobody is asked to confirm that they read
it. Staff who cannot open this page do not see it: make its PDF and give it to them.

![A procedure in force, and its earlier version](shot:hiring-procedure)

[Watch: a procedure and its versions](video:emp2-hiring-and-training@04:46)

### Write a Procedure {#hiring-procedure-new needs="MOD-16 create"}

1. Open [Training & SOPs · Procedures](/hr/training?view=procedures).
2. Press **New Procedure**.
3. Enter its **Title** and its **Category**, the day it takes effect under **Effective From**, and whom it
   **Applies To**.
4. Under **Owned By**, choose the role that keeps it up to date. It is a role and not a person, so it still
   has an owner when somebody leaves.
5. Under **Purpose**, say what it is for. Under **Steps You Already Know**, write the steps, one on each
   line.
6. Press **Save and Draft with AI**, or **Save Without Drafting** to write it yourself. If you left **Purpose** and
   the steps empty, there is one button, **Save and Open**. The procedure opens.

Praxis AI writes the document around what you gave it. Where something is missing it says so, and it never
adds a rule your company did not agree. Read it before you use it. A procedure with no text yet offers **Draft
with AI**, and **Write Text** behind the three dots.

### Change a Procedure {#hiring-procedure-edit needs="MOD-16 edit"}

1. Open the procedure from the list.
2. Press what you need. The pencil is **Edit Details**, **Edit Text** is beside the text, and the rest is behind
   the three dots when it is not the main button:

   | Button | What it does |
   |---|---|
   | **Edit Text** | Changes the words yourself. **Save Text** keeps them |
   | **Edit Details** | Changes the title, the category, the day it takes effect, whom it applies to or the owner |
   | **Redraft with AI** | Writes a new draft in place of the text, from what you type under **Purpose** and **Steps You Already Know**. Praxis asks first, and **Keep My Text** changes nothing |
   | **New Version** | Starts the next version ([Start a New Version](#hiring-procedure-version)) |
   | **Make PDF** | Makes the document and files it. **View** then opens it. After a change, the page says **The filed PDF is out of date**: press **Make It Again** |
   | **Archive** | It is no longer in force, and stays in the list marked **Archived**. **Restore** brings it back |

Making the PDF takes the right to approve, and archiving the right to delete. The CEO and Human Resources have both.

A procedure marked **Signed** keeps its words: **Edit Text** and **Redraft with AI** are gone, and the change is
made in a new version.

### Start a New Version {#hiring-procedure-version needs="MOD-16 edit"}

Use a new version when the rule itself changes, so that what was in force before can still be read.

1. Open the procedure that is in force.
2. Press the three dots, then **New Version**.
3. Enter the day it takes effect.
4. Press the button that starts it, such as `Start Version 3`.

The new version starts with the same words, for you to change. The old one is archived with its PDF, and
stays under **Versions**. House rules and onboarding tasks that use the procedure follow to the new
version by themselves.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Praxis AI could not write a draft just now, so your text has been kept as it is. Try again later. | The AI could not be reached | Your text has not changed. Try later, or write it yourself |
| This procedure has no text yet, so there is nothing to print. Write it, or have it drafted, first. | A PDF needs words | Press **Write Text** or **Draft with AI** |
| Only the version in force can be replaced. Open that one, or restore this one first. | You are looking at an archived version | Open the one marked **In Force** |
| Another version is in force. Archive it first, then restore this one. | Only one version can be in force | Archive the other one |
| This paper is signed, so it cannot be changed. Use New Version to write the next one. | The procedure is signed | Press **New Version** |

## Onboarding {#hiring-onboarding screen=/hr/training?view=onboarding}

Onboarding is the list of things to do for a new colleague: before their first day, on it, and in the
weeks after. You write a **template** once. Each hire then gets their own **checklist** from it.

![The checklist of a colleague about to start](shot:hiring-checklist)

**Checklists** opens with the most overdue first. **Sort by** can go by start date instead. The totals above,
**In Progress**, **Overdue Steps** and **Completed**, count them. A step says **Overdue** once its day has passed, and
**Due Soon** in the three days before it.

Praxis reminds nobody, and does not tell the role under **Who Does It**. The new colleague does not see the list. HR
opens it, asks each person, and ticks.

Your company starts with one template, `Standard new starter`, which is not active. Read it, change it, and press
**Activate**: until then, nobody you hire gets a checklist.

### Write a Template {#hiring-onboarding-template needs="MOD-16 approve"}

1. Open [Training & SOPs · Onboarding](/hr/training?view=onboarding) and press **Templates**.
2. Press **New Template**.
3. Enter its **Name**. Leave the **Department** and the **Job Title** blank to cover every new colleague,
   or fill them for a template of their own.
4. Press **Create**, then add its steps, one by one. ![A template and its steps](shot:hiring-onboarding-template)

   | Field | What to enter |
   |---|---|
   | **Step** | What has to be done |
   | **Day** | Counted from the first day. `0` is the first day, `7` a week later, `-7` a week before |
   | **Who Does It** | The role in charge |
   | **Required** | The checklist cannot be completed without it |

5. Press **Activate**.

A new template is not active, and a template that is not active is never used. When somebody is hired, the
one that fits them best is chosen: a template for their department and job comes before one for everybody.

### Follow a Checklist {#hiring-checklist needs="MOD-16 edit"}

1. Open [Training & SOPs · Onboarding](/hr/training?view=onboarding) and pick the person.
2. Tick each step as it is done. Praxis notes who ticked it.
3. Add a step the template does not have, with its **Due Date** and **Who Does It**, and press **Add**.
4. When everything is done, press **Mark Complete**. While a **Required** step is left, this button is grey, and the
   page says **Cannot be completed yet** and names the step. Once complete, the list is kept as it is.

Ticked by mistake? Untick it, as long as the list is not complete.

If the first day moves, press **Change Start Date**: every step still to do moves with it, except those you
added by hand. A list made with no template has no such button: change its dates one by one. If the person does not
join after all, press **Cancel Checklist** and say why.

For somebody who was not hired through Recruitment, press **New Checklist**, choose the **Employee**, the
**Template** and the **Start Date**, then press **Create**.

[Watch: a new colleague's checklist](video:emp2-hiring-and-training@05:11)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Cannot be completed yet. These must be done first: *Safety induction at the depot* | A required step is not ticked | Do it and tick it |
| No onboarding template is active. | No active template fits this person, or none is active | Press **Activate** on a template, then make their list with **New Checklist** |
| This checklist was not raised from a template, so its dates have no offsets to recompute. | It was built by hand, so its dates are yours | Change the dates you want one by one |
| One step is already done on this checklist, so it is kept as a record. Cancel it instead. | Work that was done is not deleted | Press **Cancel Checklist** |
| This checklist was cancelled, so its steps can no longer be changed. | A cancelled checklist is a record | Make a new one |

#### Related

- [Contracts](#people-contracts): a contract can be signed before the first day.
- [Staff Papers](#people-papers): the papers a new colleague must bring.

## Succession Plans {#hiring-succession screen=/hr/appraisals?view=succession}

A succession plan names who could take over a key role, and how soon. It is on the **Appraisals** page,
beside the reviews.

![Who could take over which role](shot:hiring-succession)

[Watch: who could take over](video:emp2-hiring-and-training@05:30)

### Write a Plan {#hiring-succession-new needs="MOD-19 create"}

1. Open [Appraisals · Succession Plans](/hr/appraisals?view=succession).
2. Press **New Plan**.
3. Enter the **Role**, then find the **Incumbent**, who holds it today, and the **Successor**.
4. Choose their **Readiness**: **Ready now**, **1 to 2 years** or **3+ years**.
5. Press **Add Plan**.

Nobody is told, and the people named do not see it. HR and the CEO write plans. Super Admin, Management and Finance
can read them. When one of the people named leaves the company, the plan says **Left** beside their name.

**Edit** changes a plan. To take one away, press its three dots, then **Remove Plan**.

```shot hiring-board
open: /hr/recruitment
as: clarisse
env: test
device: desktop
do:
  - click: text "Heavy Goods Driver"
  - wait: 1200
crop: viewport
marks:
  1: button "New Vacancy" | Start a role
  2: button "Unpublish" | On the careers page, or off it
  3: button "Add Applicant" | Add somebody by hand
  4: button "Move to Shortlisted" | Move a candidate to the next stage
  5: button "Hire…" | Hire this candidate
hide: main code
```

```shot hiring-vacancy-new
open: /hr/recruitment
as: clarisse
env: test
device: desktop
do:
  - click: button "New Vacancy"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: combobox "Company" | The answer
  2: button "Skip the Questions and Use a Blank Form" | Write it yourself instead
```

```shot hiring-vacancy-edit
open: /hr/recruitment
as: clarisse
env: test
device: desktop
do:
  - click: text "Warehouse Supervisor"
  - wait: 1200
  - click: button "Review Draft"
  - wait: 1200
crop: viewport
marks:
  1: textbox "Title" | What a candidate searches for
  2: button "Save" | Save. Nothing is published
```

```shot hiring-candidates
open: /hr/recruitment?view=list
as: clarisse
env: test
device: desktop
crop: viewport
marks:
  1: textbox "Search candidates" | By name, email, phone or skill
  2: combobox "Sort by" | Which come first
```

```shot hiring-candidate
open: /hr/candidates/5e0a11ed-7e1e-4c00-8a11-0000000ca001
as: patrick
env: test
device: desktop
crop: viewport
marks:
  1: combobox "Stage" | Where they are
  2: button "Email" | Write to them
  3: button "Schedule Interview" | Book an interview
  4: button "More actions" | Documents, notes, a reminder
```

```shot hiring-interview
open: /hr/candidates/5e0a11ed-7e1e-4c00-8a11-0000000ca001
as: clarisse
env: test
device: desktop
do:
  - click: button "Schedule Interview"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: textbox "Starts" | The day and the time
  2: radiogroup "Format" | In person, by phone or by video
  3: group "Panel" | The colleagues who will be there
```

```shot hiring-verdict
open: /hr/candidates/5e0a11ed-7e1e-4c00-8a11-0000000ca001?tab=interviews
as: clarisse
env: test
device: desktop
crop: viewport
marks:
  1: button "Reschedule" | Move it, and tell the panel
  2: button "Save Feedback" | Give your verdict
```

```shot hiring-documents
open: /hr/candidates/5e0a11ed-7e1e-4c00-8a11-0000000ca001?tab=documents
as: patrick
env: test
device: desktop
do:
  - click: button "Request Documents"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: group "Documents" | What you need
  2: textbox "Due By" | The last day
```

```shot hiring-hire
open: /hr/recruitment
as: clarisse
env: test
device: desktop
do:
  - click: text "Heavy Goods Driver"
  - wait: 1200
  - click: button "Hire…"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: textbox "Start Date" | Their first day
  2: button "Hire" | Create their employee record
```

```shot hiring-templates
open: /hr/recruitment
as: clarisse
env: test
device: desktop
do:
  - click: button "Email Templates"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: combobox "Template" | Which email
  2: radiogroup "Language" | English or French
  3: button "Save Template" | Keep your wording
```

```shot hiring-pool
open: /hr/recruitment?view=pool
as: clarisse
env: test
device: desktop
crop: viewport
marks:
  1: button "Consider" | Put them forward for a role
  2: button "Add Candidate" | Add somebody you met
```

```shot hiring-trainings
open: /hr/training
as: clarisse
env: test
device: desktop
crop: viewport
marks:
  1: button "Schedule Training" | Plan a session
  2: button "Who Is Current" | Who holds what
```

```shot hiring-training-new
open: /hr/training
as: clarisse
env: test
device: desktop
do:
  - click: button "Schedule Training"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: textbox "Title" | What people see in their calendar
  2: combobox "Mode" | In person, online or both
  3: combobox "Satisfies Requirement" | The qualification it gives
```

```shot hiring-session
open: /hr/training/sessions/5e0a11ed-7e1e-4c00-8a11-0000000cb003
as: clarisse
env: test
device: desktop
crop: viewport
marks:
  1: button "Mark Attended" | They came
  2: button "Undo" | Correct a mistake
  3: button "End Session" | The session is over
```

```shot hiring-current
open: /hr/training
as: clarisse
env: test
device: desktop
do:
  - click: button "Who Is Current"
  - wait: 1200
crop: viewport
marks:
  1: combobox "Requirement" | Which qualification
  2: button "New Requirement" | Ask for another one
```

```shot hiring-procedure
open: /hr/training?view=procedures
as: clarisse
env: test
device: desktop
sources: client/src/features/governance/use-decide-approval.tsx, client/src/features/hr/contract-text-editor.tsx, client/src/features/hr/contract-tokens.ts, client/src/features/hr/formatted-text.tsx, client/src/features/hr/procedure-page.tsx, client/src/features/hr/use-contract-editor.ts
do:
  - click: text "Container Receiving"
  - wait: 1500
crop: viewport
marks:
  1: button "Edit Text" | Change the words
  2: button "Make PDF" | Makes the document and files it
  3: button "Procedure actions" | A new version, a new draft, archive
```

```shot hiring-checklist
open: /hr/training?view=onboarding
as: clarisse
env: test
device: desktop
do:
  - click: text "Estelle Manga"
  - wait: dialog
  - wait: 800
  - scroll: button "Change Start Date"
  - wait: 300
crop: modal
marks:
  1: button "Change Start Date" | Move every step still to do
  2: button "Mark Complete" | Once every required step is done
```

```shot hiring-onboarding-template
open: /hr/training?view=onboarding
as: clarisse
env: test
device: desktop
do:
  - click: button "Templates"
  - wait: 1200
  - click: text "First Three Months"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: button "Deactivate" | Stop using it for new colleagues
  2: #tpl-day | Counted from the first day
  3: button "Add" | Add the step
```

```shot hiring-succession
open: /hr/appraisals?view=succession
as: clarisse
env: test
device: desktop
crop: viewport
marks:
  1: button "New Plan" | Name a successor
  2: combobox "Readiness" | Show only who is ready now
```
