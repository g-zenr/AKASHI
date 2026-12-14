# Base images pinned by tag AND digest (verified 2026-12-14 via
# `docker buildx imagetools inspect`); rebuilds are reproducible and a
# moved tag cannot silently change the image.
FROM node:22-alpine@sha256:2dcba0c1231f6aeb65339ab6c76a46f4c1e5f697de5a48243abdcbf50edbc498 AS frontend-build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# Vite build only: tsc typechecking runs in the frontend test suite, and
# must not block the production image on test-file errors.
RUN npx vite build

FROM golang:1.27.5-alpine3.24@sha256:73ccbb50bd7aee45389a12248d61e76f144a841429551fd6208201b535b09868 AS build
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/akashi-api ./cmd/api \
 && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/migrate ./cmd/migrate

# Runtime base bumped 3.22.1 -> 3.24.4: Trivy scan of the 3.22.1 image
# reported 2 CRITICAL + 29 HIGH in base packages (libcrypto3/libssl3,
# busybox, musl, zlib); see docs/sbom/trivy-api-image.json and
# docs/enterprise-readiness.md.
FROM alpine:3.24.4@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf
# Upgrade base packages to the latest patches of the pinned Alpine
# release at build time (Trivy still reported 7 HIGH in the frozen
# 3.24.4 package set; the fixes exist in the 3.24 repos).
RUN apk upgrade --no-cache \
 && apk add --no-cache ca-certificates tzdata \
 && adduser -D -u 10001 akashi
COPY --from=build /out/akashi-api /akashi-api
COPY --from=build /out/migrate /migrate
COPY database/migrations /migrations
COPY --from=frontend-build /app/dist /frontend-dist
ENV STATIC_DIR=/frontend-dist
USER akashi
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --retries=12 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null 2>&1 || exit 1
ENTRYPOINT ["/akashi-api"]
