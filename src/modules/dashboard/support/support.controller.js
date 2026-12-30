// ai:none — tenant→Praxis support tickets live in the CENTRAL platform DB (platform.support_ticket, keyed by tenant_id), and this service is addressed by `(tenantId, email)` rather than by a tenant connection. The AI toolbox runs every tool on the caller's tenant client, which cannot reach that table, and the actor carries no tenant_id — so wiring it needs the actor widened at every AI entry point first. Tracked in doc/PRAXIS_AI_AUDIT.md §0.
/**
 * Tenant-side Support & Feedback controller — thin. Tickets are scoped to the
 *  caller's tenant (req.tenant.tenant_id) and stamped with their email.
 */
const service = require("./support.service");
const surveys = require("./feature-survey.service");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { told } = require("../../../shared/db/wall-words");

const tenantId = (req) => req.tenant.tenant_id;
const email = (req) => (req.user ? req.user.email : null);
const userId = (req) => (req.user && req.user.user_id) || null;

/**
 * The wire says `attachment_ids`; the service reads `attachmentIds`. This
 * controller is the one seam that translates between the two, and it has to do
 * it EXPLICITLY rather than by handing `req.body` straight through.
 *
 * Zod strips unknown keys, so a service that destructures a spelling the
 * validator does not emit gets `undefined` and silently does nothing. That is
 * not hypothetical: passing `req.body` through meant `attachmentIds` was always
 * undefined, `linkAttachments` returned at its first line, and every screenshot
 * a tenant attached to a ticket or a reply uploaded fine, showed 100%, was
 * never linked to anything, and was deleted six hours later by the orphan
 * sweep. Green tests throughout — they called the service directly, in its own
 * spelling, so nothing ever crossed this seam.
 */
const attachmentIds = (req) => req.body.attachment_ids || [];

/**
 * Who wrote it, by name. A ticket and its replies carry the writer's EMAIL
 * (they live in the platform database, which knows no tenant's people); the
 * names are this organisation's own, read once per request from its identity
 * schema. Every person sees every ticket of their organisation (owner's
 * decision, 09/12/2026), so a list that does not say whose a ticket is lets
 * two people report the same problem twice, and a thread that calls every
 * colleague "You" reads as if the reader wrote it.
 *
 * A name that cannot be read (a person since removed, the identity schema
 * unreachable) is simply absent: the screen falls back to the email.
 */
async function namesFor(req, emails) {
  const wanted = [...new Set(emails.filter(Boolean).map((e) => String(e).toLowerCase()))];
  if (!wanted.length || !req.identityDb) return new Map();
  try {
    const rows = await req.identityDb(async (c) => {
      const r = await c.query(
        "SELECT lower(email) AS email, full_name FROM app_user WHERE lower(email) = ANY($1::text[])",
        [wanted],
      );
      return r.rows;
    });
    return new Map(rows.filter((r) => r.full_name).map((r) => [r.email, r.full_name]));
  } catch {
    /* @silent:storage a missing name costs the screen the email instead of the
       name, never the ticket the person opened. */
    return new Map();
  }
}

const nameOf = (names, address) => (address ? names.get(String(address).toLowerCase()) || null : null);

/**
 * Feature Feedback (0149). The forward picker and the forward itself are for a
 * tenant admin only; the read says whether the caller is one, so the screen
 * offers Forward only where it will work.
 */
async function adminOrRefuse(req) {
  const admin = await req.identityDb((c) => surveys.isAdmin(c, req.user));
  if (!admin) throw new AppError("PERMISSION_DENIED", "Only an administrator of your organisation can forward a questionnaire.", 403);
}

const surveyHandlers = {
  surveyList: asyncHandler(async (req, res) =>
    res.json({ data: await surveys.list(tenantId(req), email(req)) }),
  ),
  surveyGet: asyncHandler(async (req, res) => {
    const s = await surveys.get(tenantId(req), email(req), req.params.id);
    const admin = req.identityDb ? await req.identityDb((c) => surveys.isAdmin(c, req.user)) : false;
    res.json({ data: { ...s, can_forward: admin && s.state === "OPEN" } });
  }),
  surveyRespond: asyncHandler(async (req, res) => {
    const names = await namesFor(req, [email(req)]);
    res.json({
      data: await surveys.respond(
        tenantId(req),
        { email: email(req), fullName: nameOf(names, email(req)) },
        req.params.id,
        { lang: req.body.lang, answers: req.body.answers },
      ),
    });
  }),
  surveyColleagues: asyncHandler(async (req, res) => {
    await adminOrRefuse(req);
    const q = typeof req.query.q === "string" ? req.query.q.slice(0, 80) : "";
    res.json({
      data: await req.identityDb((c) => surveys.colleagues(c, tenantId(req), req.user, req.params.id, { q })),
    });
  }),
  surveyForward: asyncHandler(async (req, res) => {
    await adminOrRefuse(req);
    const names = await namesFor(req, [email(req)]);
    res.json({
      data: await req.identityDb((c) =>
        surveys.forward(c, tenantId(req), req.user, req.params.id, req.body.people, {
          forwarderName: nameOf(names, email(req)),
        }),
      ),
    });
  }),
};

module.exports = {
  ...surveyHandlers,
  create: asyncHandler(async (req, res) =>
    res.status(201).json({
      data: await service.create(tenantId(req), email(req), {
        userId: userId(req),
        kind: req.body.kind,
        title: req.body.title,
        body: req.body.body,
        context: req.body.context,
        attachmentIds: attachmentIds(req),
      }),
    }),
  ),
  list: asyncHandler(async (req, res) => {
    const rows = await service.list(tenantId(req), { status: req.query.status });
    const names = await namesFor(req, rows.map((r) => r.raised_by_email));
    const data = rows.map((r) => ({ ...r, raised_by_name: nameOf(names, r.raised_by_email) }));
    // Kept on the platform, where no rule of the company wall reaches.
    res.json({ data: await req.tenantDb((c) => told(c, data)) });
  }),
  get: asyncHandler(async (req, res) => {
    const t = await service.get(tenantId(req), req.params.id);
    const names = await namesFor(req, [
      t.raised_by_email,
      ...t.replies.filter((r) => r.author_side === "TENANT").map((r) => r.author_label),
    ]);
    const data = {
      ...t,
      raised_by_name: nameOf(names, t.raised_by_email),
      replies: t.replies.map((r) => ({
        ...r,
        author_name: r.author_side === "TENANT" ? nameOf(names, r.author_label) : null,
      })),
    };
    res.json({ data: await req.tenantDb((c) => told(c, data)) });
  }),
  reply: asyncHandler(async (req, res) =>
    res.status(201).json({
      data: await service.reply(tenantId(req), email(req), req.params.id, {
        userId: userId(req),
        body: req.body.body,
        attachmentIds: attachmentIds(req),
      }),
    }),
  ),
  csat: asyncHandler(async (req, res) =>
    res.json({ data: await service.submitCsat(tenantId(req), req.params.id, req.body.csat) }),
  ),
  // `singleFile("file")` runs before this handler — req.file is the multer
  // shape ({ buffer, mimetype, originalname }).
  uploadAttachment: asyncHandler(async (req, res) =>
    res.status(201).json({ data: await service.upload(tenantId(req), email(req), req.file) }),
  ),
  attachmentBytes: asyncHandler(async (req, res) => {
    const { buffer, mime, name } = await service.attachmentBytes(
      tenantId(req),
      email(req),
      req.params.id,
    );
    res.set("Content-Type", mime);
    // Inline, not attachment: a screenshot in a support thread is looked at,
    // not archived. The filename stays on the header for the rare save-as.
    res.set("Content-Disposition", `inline; filename="${String(name).replace(/"/g, "")}"`);
    res.set("Cache-Control", "private, max-age=3600");
    res.send(buffer);
  }),
};
