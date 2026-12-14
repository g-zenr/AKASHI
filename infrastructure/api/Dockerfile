FROM node:22-alpine AS frontend-build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# Vite build only: tsc typechecking runs in the frontend test suite, and
# must not block the production image on test-file errors.
RUN npx vite build

FROM golang:1.27.5-alpine3.24 AS build
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/akashi-api ./cmd/api \
 && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/migrate ./cmd/migrate

FROM alpine:3.22.1
RUN apk add --no-cache ca-certificates tzdata \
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
