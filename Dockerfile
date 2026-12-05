# One image for every backend process; docker-compose picks the command.
FROM node:24-alpine
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
RUN npm ci

COPY . .
