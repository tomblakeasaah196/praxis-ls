"use strict";

/**
 * /robots.txt and /sitemap.xml, per host.
 *
 * Registered in server.js AHEAD of the public-web mounts, because on a
 * WORKSPACE host neither mount claims `/robots.txt`, and a workspace host is
 * precisely the one that needs to say "do not index me".
 *
 * Being ahead of the mounts also puts them ahead of the surface middleware, so
 * each handler resolves the host's surface itself (host-surface.js). Reading
 * `req.hostSurface` here without that is the bug that shipped: every tenant's
 * own domain answered "Disallow: /" and had no sitemap.
 */

const publicHead = require("./public-head");
const paths = require("./public-web-paths");
const { resolveHostSurface, hostOf } = require("./host-surface");
const { logger } = require("../../config/logger");
const indexNow = require("./indexnow");
const publicIcons = require("./public-icons");

/**
 * @param {{ servePublicWeb: boolean }} opts  SERVE_PUBLIC_WEB: whether a
 *   workspace host also answers the marketing prefix.
 */
function seoRoutes({ servePublicWeb }) {
  const servesPublic = async (req) => (await resolveHostSurface(req)) === "public" || Boolean(servePublicWeb);
  const baseOf = (req) => req.publicBase || paths.DEFAULT_BASE;

  async function robotsTxt(req, res) {
    const origin = `${req.protocol}://${req.headers.host}`;
    const pub = await servesPublic(req);
    res
      .type("text/plain")
      .set("Cache-Control", "public, max-age=3600")
      // A noindex host (SEO_NOINDEX_HOSTS, or a staging-style first label)
      // refuses the whole crawl, whatever surface it serves.
      .send(publicHead.robots(origin, pub, baseOf(req), hostOf(req)));
  }

  async function sitemapXml(req, res, next) {
    const host = hostOf(req);
    if (!(await servesPublic(req)) || publicHead.isNoindexHost(host)) return next();
    const origin = `${req.protocol}://${req.headers.host}`;
    try {
      const xml = await publicHead.sitemap(host, origin, baseOf(req));
      res.type("application/xml").set("Cache-Control", "public, max-age=3600").send(xml);
    } catch (err) {
      // A sitemap that 500s is worse than one that is briefly absent: a crawler
      // retries a 404 and gives up on repeated errors.
      logger.warn({ err, host }, "sitemap failed");
      next();
    }
  }

  /**
   * /llms.txt and /llms-full.txt: the tenant's AI profile, for AI assistants
   * (see llms-txt.js). 404 when the host serves no public site, is a
   * rehearsal, or the tenant has written no profile: never invented text.
   */
  const llms = (full) => async function llmsTxt(req, res, next) {
    const host = hostOf(req);
    if (!(await servesPublic(req))) return next();
    const origin = `${req.protocol}://${req.headers.host}`;
    try {
      const text = await require("./llms-txt").build(host, origin, baseOf(req), { full });
      if (!text) return res.status(404).type("text/plain").send("Not found");
      res.type("text/markdown").set("Cache-Control", "public, max-age=3600").send(text);
    } catch (err) {
      logger.warn({ err, host }, "llms.txt failed");
      res.status(404).type("text/plain").send("Not found");
    }
  };

  /**
   * /<key>.txt: the IndexNow key file (see indexnow.js). Answered only on a
   * host whose surface is public, and only for THAT host's own key; any other
   * 32-hex `.txt` path falls through to whatever answered it before.
   */
  async function indexNowKey(req, res, next) {
    if ((await resolveHostSurface(req)) !== "public") return next();
    const key = indexNow.keyFor(hostOf(req));
    if (req.path !== "/" + key + ".txt") return next();
    res.type("text/plain").set("Cache-Control", "public, max-age=86400").send(key);
  }

  /**
   * /favicon.ico, the square PNGs and the touch icon, drawn from the TENANT's
   * favicon or logo (public-icons.js). Falls through whenever the host serves
   * no public site or its tenant has no picture, so a tenant's domain without
   * one keeps its 404 and the platform's own hosts answer exactly as before:
   * nothing here ever serves the Praxis mark.
   *
   * A day at the edge with an ETag, like the share card: the address is fixed,
   * so a new icon is picked up on the next revalidation rather than never.
   */
  async function siteIcon(req, res, next) {
    if (!(await servesPublic(req))) return next();
    const host = hostOf(req);
    let file = null;
    try {
      file = await publicIcons.fileFor(host, req.path);
    } catch (err) {
      logger.warn({ err, host }, "site icon failed - falling through");
    }
    if (!file) return next();
    res
      .type(file.type)
      .set("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800")
      .set("ETag", file.etag)
      .set("X-Content-Type-Options", "nosniff")
      .send(file.body);
  }

  return { robotsTxt, sitemapXml, llmsTxt: llms(false), llmsFullTxt: llms(true), indexNowKey, siteIcon };
}

module.exports = {
  seoRoutes,
  INDEXNOW_KEY_PATH: /^\/[0-9a-f]{32}\.txt$/,
  // The addresses `siteIcon` answers, for server.js to register.
  SITE_ICON_PATHS: publicIcons.PATHS,
};
