# The link between the two servers' databases (doc/STANDBY.md).
#
# One SSH tunnel, kept open: the other server's Postgres (on ITS loopback)
# appears on this container's LOCAL_PORT, for this server's Postgres to
# subscribe to. Used on both servers: on the ops server it reaches the main
# server's databases (the live copy); on the main server it reaches the ops
# server's (the way back after a stand-in).
#
# Multi-arch base (x86 main server, ARM ops server), pinned by digest.
FROM alpine:3.20@sha256:d9e853e87e55526f6b2917df91a2115c36dd7c696a35be12163d44e6e2a4b6bc
RUN apk add --no-cache openssh-client tini
COPY link.sh /usr/local/bin/link.sh
RUN chmod 755 /usr/local/bin/link.sh
# The listener exists only while the tunnel is up (ExitOnForwardFailure), so
# "is the port open" is "is the link up".
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD nc -z 127.0.0.1 "$LOCAL_PORT" || exit 1
ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/link.sh"]
