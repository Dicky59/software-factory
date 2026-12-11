# Built with network access, from tracked files only. Runs of this image never have network.
FROM node:24-slim
ENV NEXT_TELEMETRY_DISABLED=1 CI=1
RUN npm install -g pnpm@12.29.0 && mkdir /work && chown node:node /work
USER node
WORKDIR /work
COPY --chown=node:node . .
RUN pnpm install --frozen-lockfile --ignore-scripts
