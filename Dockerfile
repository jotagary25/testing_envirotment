FROM oven/bun:1.4.4-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY tsconfig.json ./
COPY src ./src

ENV NODE_ENV=production \
    PORT=3000 \
    MEDIA_DIR=/data/media
EXPOSE 3000

CMD ["bun", "src/main.ts"]
