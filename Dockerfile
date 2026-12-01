# Force Paasta (and any container-based host) to treat this as a Node.js app.
# Without this file Paasta auto-detects Vite and serves only the static build,
# so /api/* returns 404.
FROM node:22-alpine

WORKDIR /app

# Install dependencies first for better layer caching.
COPY package*.json ./
RUN npm ci

# Build the SPA and compile server.ts -> server.js.
COPY . .
RUN npm run build

ENV NODE_ENV=production
EXPOSE 3000

CMD ["npm", "start"]
