# The image every stage starts from. A local build pulls it from Docker Hub.
# CI passes the very same image, pinned by digest, from this repository's GHCR
# copy (scripts/ci/base-images.sh reads this default and keeps that copy).
ARG NODE_IMAGE=node:20-alpine
FROM ${NODE_IMAGE} AS base
# chromium + shared libs/fonts: PDF rendering (invoices, reports, payslips) goes
# through src/services/pdf.service.js (playwright-core) from both the API process
# (runtime) and the BullMQ worker (report-processor.js), so both stages need a
# working headless Chromium. A downloaded Chromium is glibc-only and fails to
# launch on musl, so we install the distro package instead and point the
# renderer at it (PUPPETEER_EXECUTABLE_PATH below; the name is left over from
# Puppeteer, which playwright-core replaced, so no deployed .env has to change).
# playwright-core never downloads a browser, so there is nothing to skip during
# `npm ci`. ttf-freefont gives PDF output
# (e.g. the ₦ Naira sign in pdf.templates.js) broad glyph coverage.
# postgresql16-client is PINNED TO THE SERVER MAJOR (docker-compose runs
# pgvector/pgvector:pg16), not left as the floating `postgresql-client`.
#
# WS-B1 runs pg_dump from the worker container, and pg_dump REFUSES to dump a
# server newer than itself — "server version 16.2; pg_dump version 15.6" and it
# aborts. Unpinned, the client version rides whatever Alpine the current
# node:20-alpine happens to be built on, so a base-image rebuild months from now
# could move it under a server that has not changed. The failure would land at
# 01:00 in a container nobody watches, and the symptom is silence: no dump, no
# alert unless one is configured. Pinning makes the dependency explicit and
# turns a future mismatch into a BUILD failure instead of a backup one.
#
# When the server major moves, this pin moves with it — and `npm run
# db:backup:preflight` checks the pair at runtime either way.
#
# age and GNU tar: every backup set is encrypted with age before it touches the
# disk (doc/OPS_PLATFORM_PLAN.md decision 1), and its settings and documents
# are tar archives. GNU tar rather than BusyBox's for `-T` (a list of files)
# and `-O` (extract one document to stdout), which a restore relies on.
#
# font-noto-emoji: a certified conversation prints the messages people wrote,
# and without it every emoji in one comes out as an empty box.
RUN apk add --no-cache \
      ffmpeg tini \
      postgresql16-client \
      age tar \
      chromium nss freetype harfbuzz ca-certificates ttf-freefont font-noto-emoji
# Alpine's chromium package installs the binary at /usr/bin/chromium (the legacy
# /usr/bin/chromium-browser name no longer exists on current Alpine). pdf.service
# also auto-detects the real path, so a mismatch here no longer breaks rendering.
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json* ./
# packages/shared MUST be present before install (its package.json, see the
# 4 Dec 2026 note below the history). package.json declares
#   "@praxis/shared": "file:packages/shared"
# and a file: dependency is resolved at install time — without the directory
# present, npm cannot link it.
#
# 2026-08-04: this was missing, and the failure mode was quiet. The layer was
# cached from before @praxis/shared was added, so builds kept succeeding while
# producing an image whose node_modules had no @praxis/shared. The only importer
# is finance/final_invoice/final_invoice.validator.js, so `require()` of that
# module threw and the module-loader skipped it — meaning the INVOICING MODULE
# was absent from the running API and every one of its routes 404'd,
# indistinguishable from a wrong URL (audit API F-19).
#
# It was also a time bomb: the next change to package.json invalidates the cache,
# npm install hits the missing path, and the build fails outright.
#
# Caught by `npm test` (ai-readiness + ai-writes), which is the argument for
# running the suite rather than reasoning about it.
#
# Only packages/shared's package.json, not the directory (4 Dec 2026). npm links
# a `file:` dependency (the lockfile says `"link": true`: node_modules/@praxis/
# shared is a symlink to ../packages/shared) and needs only the target's
# manifest to do it, so the install layer is keyed on package.json files alone
# and survives every change to a schema. The files themselves arrive with
# `COPY . .` in the runtime and worker stages, where the symlink resolves.
COPY packages/shared/package.json ./packages/shared/package.json
# `npm install`, NOT `npm ci`: the lockfile is Windows-generated, so `ci` would
# omit the Linux/musl platform binaries (sharp, argon2, …) and the app would
# crash at require-time. install re-resolves platform-specific optional deps.
RUN npm install --omit=dev --no-audit --no-fund

# ---- SPA build ------------------------------------------------------------
# server.js serves client/dist as the single-origin PWA when it exists — the
# deployed container must ship it or users get a bare API. The client declares
# "praxis-ls": "file:.." so npm needs the repo root's manifests here. Same
# Windows-lockfile caveat → npm install (vite/rollup need linux-musl binaries).
#
# The dependencies are installed from the manifests alone, in a layer of their
# own (4 Dec 2026): a change to the code re-runs the build but not the install,
# which is the slower half of this stage. npm needs three manifests to resolve
# the client's tree, because it links `praxis-ls: file:..` (the repo root) and
# `@praxis/shared: file:../packages/shared`: the client's own, the root's and
# packages/shared's. Checked by installing from copies of those manifests alone:
# the same links, and nothing else needed. `COPY . .` then adds the code on top
# of node_modules (.dockerignore keeps every node_modules out of the context).
FROM base AS clientbuild
COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY client/package.json client/package-lock.json* ./client/
RUN npm install --prefix client --no-audit --no-fund
COPY . .
# The commit this bundle is built from, baked in as VITE_BUILD_SHA so every
# browser fault report carries `release` (audit 08/12/2026: it was never set,
# so "is this fault from the build we just shipped?" had no answer). Declared
# after the install layer so a new commit does not invalidate that cache.
ARG BUILD_SHA=""
ENV VITE_BUILD_SHA=$BUILD_SHA
RUN npm run build --prefix client

# ---- Platform console build ----------------------------------------------
# The Praxis-side admin console (platform-console/) is its own Vite app; server.js
# serves its dist ONLY on the admin host (PLATFORM_CONSOLE_HOST). Same Windows-
# lockfile caveat → npm install (vite/rollup need linux-musl binaries).
FROM base AS consolebuild
COPY platform-console/package.json platform-console/package-lock.json* ./platform-console/
RUN npm install --prefix platform-console --no-audit --no-fund
COPY platform-console/ ./platform-console/
# The commit this bundle is built from, baked in as VITE_BUILD_SHA so every
# browser fault report carries `release` (audit 08/12/2026: it was never set,
# so "is this fault from the build we just shipped?" had no answer). Declared
# after the install layer so a new commit does not invalidate that cache.
ARG BUILD_SHA=""
ENV VITE_BUILD_SHA=$BUILD_SHA
RUN npm run build --prefix platform-console

# ---- Public web build ------------------------------------------------------
# The stranger-facing app (public-web/): /public/* marketing and /portal/* for
# external users, served on the tenant host when SERVE_PUBLIC_WEB is on.
#
# `COPY . .` rather than the app directory alone, because the app depends on
# `file:../packages/brand` (`@praxis/brand/tokens.css` is imported by its
# index.css), and npm needs the package's own folder present at install time —
# the same reason the clientbuild stage above copies the repo root's manifests.
#
# `npm ci`, deliberately — unlike the clientbuild stage above, whose lockfile was
# generated on Windows and therefore has to be installed with `npm install`. This
# lockfile records every platform optional for esbuild and rollup (48 entries:
# win32-x64/ia32/arm64, linux-x64-gnu AND -musl, darwin, android…), because it was
# generated by a plain `npm install` on Linux rather than pruned per-platform. So
# `npm ci` resolves on the Alpine builder, and it buys the check `install` cannot:
# a `package.json` whose dependencies and lockfile disagree fails this build at
# once, instead of shipping a container built against a dependency set nobody
# reviewed. Verified: `npm ci --prefix public-web` installs 413 packages clean
# (344 before fontkit, which `check:fonts-fallback` needs and which this stage
# discards — the runtime stage copies public-web/dist and no node_modules).
#
# As in the client stage, the install is its own layer, keyed on the manifests:
# public-web's two and `@praxis/brand`'s, which npm links and needs only the
# manifest of to do it. The folder's files arrive with `COPY . .` before the
# build.
FROM base AS publicwebbuild
COPY packages/brand/package.json ./packages/brand/package.json
COPY public-web/package.json public-web/package-lock.json* ./public-web/
RUN npm ci --prefix public-web --no-audit --no-fund
COPY . .
# The commit this bundle is built from, baked in as VITE_BUILD_SHA so every
# browser fault report carries `release` (audit 08/12/2026: it was never set,
# so "is this fault from the build we just shipped?" had no answer). Declared
# after the install layer so a new commit does not invalidate that cache.
ARG BUILD_SHA=""
ENV VITE_BUILD_SHA=$BUILD_SHA
RUN npm run build --prefix public-web

FROM base AS runtime
# LibreOffice, for the Library's preview of Word, Excel, CSV and PowerPoint
# files (DOC-05, src/services/office-preview/soffice.js). The owner chose it
# over a browser-side viewer and over any Google or Microsoft service: it lays
# the page out as Office does, it reads the old binary formats (.doc, .xls,
# .ppt) too, and the file never leaves this server.
#
# RUNTIME ONLY, not `base`: the API converts, inside the preview request, and
# nothing else does. The worker and the build stages would carry several
# hundred MB for nothing. Writer, Calc and Impress rather than the
# `libreoffice` metapackage, which adds Base, Math, Draw and a Postgres
# connector that a conversion to PDF never loads.
#
# font-liberation and font-carlito are metric-compatible with Arial, Times New
# Roman, Courier New and Calibri. Without them LibreOffice substitutes a font
# of different widths, every line breaks somewhere else, and a one-page letter
# previews as two. Installed in their own layer, after the base, so a
# dependency change does not refetch them.
RUN apk add --no-cache \
      libreoffice-writer libreoffice-calc libreoffice-impress \
      font-liberation font-carlito
# `--chown` on every COPY rather than a `chown -R` afterwards: same ownership,
# but `chown -R` rewrites every file into a new layer, so each image carried the
# whole of /app (node_modules included) twice. See SEC-L1 below.
COPY --chown=node:node --from=deps /app/node_modules ./node_modules
COPY --chown=node:node . .
COPY --chown=node:node --from=publicwebbuild /app/public-web/dist ./public-web/dist
COPY --chown=node:node --from=clientbuild /app/client/dist ./client/dist
COPY --chown=node:node --from=consolebuild /app/platform-console/dist ./platform-console/dist
ENV NODE_ENV=production
# Build identity (audit TEST-R2 / OBS-I5). A running container could not say
# which commit it was, so "is the fix deployed?" and "which image do I roll back
# to?" were both unanswerable from the running system. Surfaced on
# /api/health and /api/health/ready; passed in by scripts/deploy.sh.
ARG BUILD_SHA=""
ARG BUILD_TIME=""
ENV BUILD_SHA=$BUILD_SHA \
    BUILD_TIME=$BUILD_TIME
LABEL org.opencontainers.image.revision=$BUILD_SHA \
      org.opencontainers.image.created=$BUILD_TIME
EXPOSE 8080
# SEC-L1 — do not run the application as root.
#
# Both stages ran as root, and compose bind-mounts ./data (the document vault),
# ./media, ./uploads and ./logs into them. A single RCE-class bug in a
# root-owned process therefore reached the host filesystem with full rights over
# every file it could see, and the vault holds contracts, payslips and ID
# documents. Dropping to an unprivileged user does not fix such a bug; it caps
# what one costs.
#
# `node` (uid 1000) already exists in node:*-alpine, so there is no user to
# create. /app is chowned so anything the image itself writes stays writable.
#
# THE BIND MOUNTS ARE THE OPERATIONAL HALF, and this is the part that breaks a
# deployment if it is skipped: a host directory owned by root stays root-owned
# inside the container, so the app would start and then fail its first write —
# a rendered PDF, a log line — at runtime rather than at boot. scripts/deploy.sh
# now chowns those four paths to 1000:1000 before bringing containers up. An
# existing deployment's files are root-owned today, so that first run does the
# one-off repair.
#
# The files are already node's (`COPY --chown` above); /app itself was made by
# WORKDIR as root, so only the directory needs it. Not `chown -R`: that copied
# every file into a second layer.
RUN chown node:node /app
USER node
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/server.js"]

FROM base AS worker
# tesseract, with its French and English: it reads the pages of a scanned text in
# Learning, so the text can be searched (src/services/scan-page.js, owner,
# 29/12/2026). It is free, it weighs 24 MB, and the page never leaves this
# server. WORKER ONLY: nothing reads a page while somebody waits for an answer.
RUN apk add --no-cache tesseract-ocr tesseract-ocr-data-fra tesseract-ocr-data-eng
COPY --chown=node:node --from=deps /app/node_modules ./node_modules
COPY --chown=node:node . .
ENV NODE_ENV=production
ENV ENABLE_WORKERS=true
# Same build identity as `runtime`. CI builds this image and the deploy only
# downloads it, so scripts/deploy.sh checks this label against the commit it is
# deploying before anything runs it.
ARG BUILD_SHA=""
ARG BUILD_TIME=""
LABEL org.opencontainers.image.revision=$BUILD_SHA \
      org.opencontainers.image.created=$BUILD_TIME
# SEC-L1 — same treatment as `runtime`; the worker mounts the same ./data.
RUN chown node:node /app
USER node
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/jobs/workers.js"]
