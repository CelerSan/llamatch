# Frontend image. Build targets: `dev` (Vite dev server, code mounted, node_modules in a volume).
# The production build is added at step 31.

FROM node:22-trixie-slim AS dev

# Run as the developer's user so files written in mounted folders belong to them, not root.
ARG UID=1000
ARG GID=1000
RUN mkdir -p /app/node_modules && chown -R "${UID}:${GID}" /app
USER ${UID}:${GID}

ENV HOME=/tmp \
    npm_config_update_notifier=false \
    npm_config_fund=false \
    npm_config_audit=false

WORKDIR /app
COPY --chown=${UID}:${GID} package.json package-lock.json ./
RUN npm ci && npm cache clean --force

EXPOSE 5173
CMD ["./node_modules/.bin/vite"]
