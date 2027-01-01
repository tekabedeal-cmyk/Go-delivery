import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { Response } from "express";

/**
 * §18.0 error envelope: every failure renders `{ error: { code, message,
 * details? } }` — no stack traces (§17.4). Exceptions that already carry a
 * `code` (auth, state machine, rate limiter) pass through unchanged; anything
 * unmapped falls back to the standard §18.0 code for its status.
 */
const STATUS_CODES: Record<number, string> = {
  400: "VALIDATION_ERROR",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  405: "VALIDATION_ERROR",
  409: "CONFLICT",
  413: "VALIDATION_ERROR",
  415: "VALIDATION_ERROR",
  422: "OUT_OF_ZONE",
  429: "RATE_LIMITED",
  500: "INTERNAL_ERROR",
  503: "SERVICE_UNAVAILABLE",
};

function fallbackCode(status: number): string {
  if (STATUS_CODES[status]) return STATUS_CODES[status] as string;
  return status >= 500 ? "SERVICE_UNAVAILABLE" : "VALIDATION_ERROR";
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();

    // Prisma known errors → client-safe status + code (no driver details out).
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      const status = exception.code === "P2002" ? 409 : exception.code === "P2025" ? 404 : 500;
      const code = exception.code === "P2002" ? "CONFLICT" : exception.code === "P2025" ? "NOT_FOUND" : "INTERNAL_ERROR";
      if (status === 500) this.logger.error(`Prisma ${exception.code}: ${exception.message}`);
      res.status(status).json({ error: { code, message: status === 500 ? "Internal server error" : "Conflicting request" } });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      const obj: Record<string, unknown> =
        typeof payload === "string" ? { message: payload } : (payload as Record<string, unknown>);
      const code = typeof obj.code === "string" ? obj.code : fallbackCode(status);
      const message =
        typeof obj.message === "string" ? obj.message : exception.message;
      const details =
        obj.details ?? (Array.isArray(obj.errors) ? obj.errors : undefined);
      res.status(status).json({
        error: { code, message, ...(details !== undefined ? { details } : {}) },
      });
      return;
    }

    // Unexpected: keep full detail in server logs only (§17.4).
    this.logger.error("Unhandled exception", exception instanceof Error ? exception.stack : String(exception));
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Internal server error" },
    });
  }
}
