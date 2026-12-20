# Stage 1: Build Frontend (React + Vite)
FROM node:22-slim AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
ARG VITE_DOMAIN=examguard.shadyfyrix.id.vn
ENV VITE_DOMAIN=${VITE_DOMAIN}
RUN npm run build

# Stage 2: Production Runtime (Express + Socket.IO + Static SPA)
FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV SERVE_STATIC=true
ENV PORT=3011

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY server ./server
COPY public ./public

RUN mkdir -p /app/uploads/data /app/uploads/violations /app/uploads/exam-papers /app/uploads/question-media /app/face_data \
    && chown -R node:node /app

USER node

EXPOSE 3011

CMD ["node", "server/server.js"]
