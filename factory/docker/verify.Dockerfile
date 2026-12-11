# Built with network access, from tracked files only. Runs of this image never have network.
# Only what verify needs is copied, so changes to factory/ do not force a rebuild.
# Keep this list in step with IMAGE_FILES in factory/src/verify/image.ts.
FROM node:24-slim
ENV NEXT_TELEMETRY_DISABLED=1 CI=1
RUN npm install -g pnpm@12.29.0 && mkdir /work && chown node:node /work
USER node
WORKDIR /work
COPY --chown=node:node package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY --chown=node:node factory/package.json factory/
COPY --chown=node:node app/ app/
RUN pnpm install --frozen-lockfile --ignore-scripts
