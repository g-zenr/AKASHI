# Official MinIO images were withdrawn from public registries in late 2025
# (verified 2026-12-14: docker.io/minio/minio and quay.io/minio/minio deny
# pulls, dl.min.io returns 410). Build the same releases from the official
# github.com/minio source instead. Pinned tags:
#   minio RELEASE.2025-10-15T17-29-55Z, mc RELEASE.2025-08-13T08-35-41Z
FROM golang:1.24.6-alpine3.22 AS build

RUN apk add --no-cache git gcc musl-dev

ARG MINIO_VERSION=RELEASE.2025-10-15T17-29-55Z
ARG MC_VERSION=RELEASE.2025-08-13T08-35-41Z

RUN git clone --depth 1 --branch "$MINIO_VERSION" https://github.com/minio/minio.git /src/minio \
 && cd /src/minio && CGO_ENABLED=0 go build -trimpath \
      -ldflags "-s -w -X github.com/minio/minio/cmd.Version=$MINIO_VERSION -X github.com/minio/minio/cmd.ReleaseTag=$MINIO_VERSION -X github.com/minio/minio/cmd.CommitID=$MINIO_VERSION" \
      -o /out/minio .

RUN git clone --depth 1 --branch "$MC_VERSION" https://github.com/minio/mc.git /src/mc \
 && cd /src/mc && CGO_ENABLED=0 go build -trimpath \
      -ldflags "-s -w -X github.com/minio/mc/cmd.Version=$MC_VERSION -X github.com/minio/mc/cmd.ReleaseTag=$MC_VERSION -X github.com/minio/mc/cmd.CommitID=$MC_VERSION" \
      -o /out/mc .

FROM alpine:3.22.1 AS minio-final
RUN apk add --no-cache ca-certificates tzdata \
 && adduser -D -u 10001 -h /data minio
COPY --from=build /out/minio /usr/local/bin/minio
USER minio
VOLUME ["/data"]
EXPOSE 9000 9001
ENTRYPOINT ["minio"]
CMD ["server", "/data", "--console-address", ":9001"]

FROM alpine:3.22.1 AS mc-final
RUN apk add --no-cache ca-certificates
COPY --from=build /out/mc /usr/local/bin/mc
ENTRYPOINT ["mc"]
