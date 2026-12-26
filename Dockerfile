# Typst CLI for tailored-resume PDF export (Apache-2.0): the static musl build,
# pinned by version and SHA-256 (from the GitHub release's asset digests).
FROM alpine:3.25 AS typst
ARG TARGETARCH
ARG TYPST_VERSION=0.15.1
ARG TYPST_SHA256_AMD64=a6d077d0a95eed5a2eba715b2dae06be954f624ccbf85758a03f389ded33118c
ARG TYPST_SHA256_ARM64=5aa8d74a3d906e60ea12a66ac2f37f8eef1b14cbad7182a745e393a10c23dcee
RUN set -eu; \
    case "${TARGETARCH:-amd64}" in \
      amd64) triple=x86_64-unknown-linux-musl; sum="$TYPST_SHA256_AMD64" ;; \
      arm64) triple=aarch64-unknown-linux-musl; sum="$TYPST_SHA256_ARM64" ;; \
      *) echo "No pinned Typst build for $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    apk add --no-cache xz; \
    wget -q -O /tmp/typst.tar.xz "https://github.com/typst/typst/releases/download/v${TYPST_VERSION}/typst-${triple}.tar.xz"; \
    echo "${sum}  /tmp/typst.tar.xz" | sha256sum -c -; \
    tar -xJf /tmp/typst.tar.xz -C /tmp; \
    install -m 0755 "/tmp/typst-${triple}/typst" /usr/local/bin/typst; \
    /usr/local/bin/typst --version

FROM node:26-alpine

COPY --from=typst /usr/local/bin/typst /usr/local/bin/typst

WORKDIR /app

RUN chown node:node /app

USER node

COPY --chown=node:node package*.json prisma.config.ts ./
COPY --chown=node:node prisma ./prisma

RUN npm install

COPY --chown=node:node . .

# Owned by node so the anonymous /app/.next volume in docker-compose is writable.
RUN mkdir -p .next

EXPOSE 3000

CMD ["npm", "run", "dev"]
