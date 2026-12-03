# The ops server's backup agent (doc/OPS_PLATFORM_PLAN.md, PR 1).
# Node 20 for the agent, age to open sets, rclone for Google Drive, and the
# Postgres 16 client for the weekly restore test (the main server runs 16).
FROM node:20-alpine
RUN apk add --no-cache age tar rclone postgresql16-client ca-certificates tzdata
WORKDIR /agent
COPY agent.js mail.js backup-ladder.js ./
# Runs as root INSIDE the container so it can read the root-only key file
# mounted from the host. The container has no published port and no Docker
# socket; root here reaches only what is mounted.
ENTRYPOINT ["node", "/agent/agent.js"]
