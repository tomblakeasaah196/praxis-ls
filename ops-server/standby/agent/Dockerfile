# The standby agent (doc/STANDBY.md). Node 20 and the one package it needs
# (pg, the version the app's lockfile pins), the Postgres 16 client for the
# schema copy, age and tar to open the main server's settings capture, and
# the Docker CLI with compose to restart the app it looks after.
FROM node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293
RUN apk add --no-cache postgresql16-client age tar docker-cli docker-cli-compose ca-certificates tzdata
WORKDIR /agent
RUN npm install --omit=dev --no-audit --no-fund --no-package-lock pg@8.22.0
COPY *.js ./
ENTRYPOINT ["node", "/agent/agent.js"]
