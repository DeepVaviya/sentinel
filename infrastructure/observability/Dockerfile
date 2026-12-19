ARG BASE
FROM busybox:1.37.0-musl AS probe
FROM ${BASE}
COPY --from=probe /bin/busybox /busybox
