FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3001

WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/admin ./apps/admin

ARG API_ORIGIN=http://api:3000
ARG NEXT_PUBLIC_BASE_PATH=/gofoodie-admin
ENV API_ORIGIN=${API_ORIGIN} \
    NEXT_PUBLIC_BASE_PATH=${NEXT_PUBLIC_BASE_PATH}

RUN pnpm install --frozen-lockfile --prod=false --filter @go-foodie/admin... \
    && pnpm --filter @go-foodie/admin build

EXPOSE 3001
CMD ["pnpm", "--filter", "@go-foodie/admin", "start"]
