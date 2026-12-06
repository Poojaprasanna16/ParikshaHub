# One image for every backend process; docker-compose picks the command.
FROM node:24-alpine
WORKDIR /app

# Manifests first, so dependency installation is cached between code changes.
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY services/application/package.json services/application/
COPY services/examops/package.json services/examops/
COPY services/evaluation/package.json services/evaluation/
COPY services/results/package.json services/results/
COPY services/notification/package.json services/notification/
COPY simulators/hub/package.json simulators/hub/
COPY simulators/gateway/package.json simulators/gateway/
COPY scenarios/package.json scenarios/
RUN npm ci

COPY . .
