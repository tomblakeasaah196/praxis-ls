# Praxis LS — Email: the two configurations

There are **two separate email configurations** in Praxis. They are often
confused; this doc exists so we never are.

|                     | **1. System email**                                                                                                                                   | **2. Mailbox (messaging)**                                                                                                                                     |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What it is          | Transactional sender for **system** messages the product generates: OTPs, invites, password resets, invoices/receipts, document links, notifications. | Each **user's own professional mailbox** — their company-domain address — echoed into the app so they can read, reply to and send mail without leaving Praxis. |
| Who owns the sender | The **tenant** (per-purpose `email_identity`) → falls back to a **Praxis-owned** sender.                                                              | The **individual user** (their company email + credentials).                                                                                                   |
| Where it lives      | `email_identity` + `email.default` setting; fallback in platform `mail.fallback` / env.                                                               | `email_connection` (IMAP/SMTP or Microsoft 365 / Google OAuth).                                                                                                |
| Backing module      | `src/services/email.service.js`                                                                                                                       | `src/modules/mail/` (+ BullMQ sync workers, Mail UI).                                                                                                          |
| Send path           | `email.service.send(client, { purpose: "BILLING"                                                                                                      | "DOCUMENTS"                                                                                                                                                    | "NOTIFICATIONS" | "SUPPORT" })` | `mail.service.send / reply` through the provider adapter. |
| Direction           | Outbound only (to users/clients/portals).                                                                                                             | Inbound + outbound.                                                                                                                                            |
| Configured in       | Settings → per-purpose sender; **Platform Console → Integrations → System-email fallback sender** for the fallback.                                   | Mail UI → Mailboxes (connect).                                                                                                                                 |

---

## Why a fallback for system emails

A tenant who has **not** configured their own mail (no `email_identity`, no SMTP
in Settings, DNS not pointed at us) must still receive system emails. Without a
fallback those OTPs and invoices would silently fail to send.

So resolution for **system emails** is:

```
from + transport  ← email_identity(purpose)   # tenant's own verified sender
                 → email.default setting       # tenant's shared SMTP login
                 → PLATFORM mail.fallback      # Praxis sender + deploy-wide SMTP
                 → env (SMTP_* / MAIL_*)       # last-resort default
```

Each tier answers the whole question, From included. When the tenant has its own
SMTP host and nothing names a From (no identity, no From on System Email), the
From is the SMTP sign-in if that is an email address. If it is not one, the send
fails with `MAIL_FROM_MISSING` ("add a From address in System Email"), recorded
in `email_send_log`. It never borrows the Praxis no-reply: a tenant's own server
refuses to send as another domain (`550 5.7.1 Sender is not allowed to relay`),
which is how every SmartLS email, password resets included, failed until
3 Dec 2026. System Email's Test warns when the From is not the signed-in account.

When the fallback is used, system emails go out from a Praxis-owned address:

- **`no-reply@praxisls.com`** — transactional (OTP, invites, invoices, documents, notifications)
- **`support@praxisls.com`** — the `SUPPORT` purpose

…sent through the deploy-wide SMTP. The address is always the configured fallback
From (the host only sends as its own mailboxes), but the display name is the
organisation's, `"<organisation> via Praxis LS"` (its corporate entity's trading
name, else legal name, capped at 60 characters), and Reply-To is the entity's
public email. Without either on file, the fallback's own name and reply-to are
used (owner decision, 3 Dec 2026). **That fallback is configured + live-tested
in the Platform Console** (Integrations → System-email fallback sender), stored
encrypted in the platform `mail.fallback` setting — _not_ in env. The env vars
(`SMTP_*`, `MAIL_DEFAULT_FROM`, `MAIL_SUPPORT_FROM`, `MAIL_FALLBACK_DOMAIN`) are
only the last-resort defaults for a fresh deployment.

> Note on DNS: for the fallback to be _deliverable_ (not just sent), `praxisls.com`
> itself must be properly set up with SPF/DKIM/DMARC on the deploy-wide SMTP.
> That is a one-time Praxis-side task, not something tenants configure.

## Platform-only mail rides the fallback tier

There is one sender that belongs to **neither** column above: alerts the platform
sends about itself — escalation email from the Error Command Center
(`doc/PROMPT_ErrorMonitor_Module.md` §5.3). A fatal error in the host resolver,
the tenant registry or boot itself happens _before_ any tenant is known, so there
is no `client`, no `email_identity`, and nothing for `email.service.send()` to
resolve a sender from.

This is **not a third configuration.** `src/services/platform/mail.service.js` is
a second _consumer_ of System email's bottom tier — the same `mail.fallback`
platform setting, the same `no-reply@praxisls.com`, the same deploy-wide SMTP,
resolved by the same `mail-fallback.service`. It builds its transport by calling
`email.service.transportFrom`, so there is exactly one nodemailer configuration
in the codebase, and it honours the same rule that no caller may override `from`
on the fallback relay.

Two consequences worth knowing:

- **Configuring the fallback in the Console is what turns escalation email on.**
  Until then it reports `no_smtp_configured` into
  `platform.error_escalation_log` — honestly, rather than recording a send that
  did not happen.
- **It writes no `email_send_log` row.** That table is per-tenant, and platform
  mail has no tenant; logging it under an arbitrary one would be worse than not
  logging it. The escalation log row is the durable record.

## The mailbox is independent

A user connects their mailbox (their company-domain professional address) in the
**Mail** UI. Once connected, Praxis echoes inbound mail and sends outbound mail
**as that mailbox** — `email_connection`, never the system-email sender. So a
user whose company has configured their own DNS sees their mail from their own
domain, and system emails (from the tenant / Praxis) stay clearly separate.
