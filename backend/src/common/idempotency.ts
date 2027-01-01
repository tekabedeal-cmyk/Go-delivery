import { BadRequestException, ConflictException } from "@nestjs/common";
import { Prisma } from "@prisma/client";

import { PrismaService } from "./prisma.service";

/**
 * §18.0 idempotency: money/creating/irreversible actions require an
 * `Idempotency-Key` header; a replay with the same key returns the original
 * response and never re-executes. Backed by the IdempotencyKey table (§19.2):
 * the unique key constraint serializes concurrent duplicates, a failed
 * execution releases the key so the client can safely retry, and a key
 * reused across endpoints/users is a 409.
 */

export interface IdempotentResult {
  status: number;
  body: unknown;
}

const TTL_MS = 24 * 60 * 60 * 1000;

function isUniqueViolation(e: unknown): boolean {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002"
  );
}

export function requireIdempotencyKey(header: unknown): string {
  if (typeof header !== "string" || header.trim().length === 0) {
    throw new BadRequestException({
      code: "VALIDATION_ERROR",
      message: "Idempotency-Key header is required for this action (§18.0)",
    });
  }
  return header.trim();
}

export async function runIdempotent(
  prisma: PrismaService,
  opts: { key: string; userId: string; endpoint: string },
  fn: () => Promise<IdempotentResult>,
): Promise<IdempotentResult> {
  const { key, userId, endpoint } = opts;

  let claimed = false;
  let row = await prisma.idempotencyKey.findUnique({ where: { key } });
  if (!row) {
    try {
      row = await prisma.idempotencyKey.create({
        data: {
          key,
          userId,
          endpoint,
          expiresAt: new Date(Date.now() + TTL_MS),
        },
      });
      claimed = true;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      row = await prisma.idempotencyKey.findUnique({ where: { key } });
    }
  }
  if (!row) {
    throw new ConflictException({
      code: "CONFLICT",
      message: "Idempotency key race; retry the request",
    });
  }

  if (row.endpoint !== endpoint || (row.userId ?? "") !== userId) {
    throw new ConflictException({
      code: "IDEMPOTENCY_KEY_REUSED",
      message: "Idempotency-Key was already used for a different request",
    });
  }
  if (row.statusCode !== null && row.responseJson !== null) {
    return { status: row.statusCode, body: row.responseJson };
  }
  if (!claimed) {
    throw new ConflictException({
      code: "IDEMPOTENCY_IN_PROGRESS",
      message: "A request with this Idempotency-Key is still in progress",
    });
  }

  try {
    const result = await fn();
    await prisma.idempotencyKey.update({
      where: { id: row.id },
      data: { statusCode: result.status, responseJson: result.body as Prisma.InputJsonValue },
    });
    return result;
  } catch (e) {
    // No successful execution → release the key so a retry can proceed.
    await prisma.idempotencyKey.delete({ where: { id: row.id } }).catch(() => undefined);
    throw e;
  }
}
