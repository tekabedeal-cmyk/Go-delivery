# GoFoodie API image. The build context is the monorepo root so the shared
# workspace packages remain available to the NestJS backend.
FROM node:22-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY backend ./backend
# The food catalog seed imports the approved customer menu directly so the
# public API and customer app always start from the same GoFoodie menu.
COPY apps/customer/src ./apps/customer/src

RUN pnpm install --frozen-lockfile --prod=false \
  && pnpm --filter @go-foodie/backend prisma:generate

EXPOSE 3000

CMD ["sh", "-c", "pnpm --filter @go-foodie/backend exec prisma migrate deploy && pnpm --filter @go-foodie/backend exec tsx src/main.ts"]
