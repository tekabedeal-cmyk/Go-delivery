import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import type { Request } from "express";

/**
 * §18.0 transport security + §15.5 role guards: Bearer access token on every
 * route unless marked @Public(); role checks are server-side and per-route.
 * Tokens are the access JWTs issued by AuthService (15m, §24 C1); refresh
 * tokens carry typ:"refresh" and are rejected here, and refresh secrets differ.
 */

export interface AuthUser {
  sub: string;
  role: "CUSTOMER" | "DRIVER" | "ADMIN" | "BUSINESS";
}
export interface AuthedRequest extends Request {
  user?: AuthUser;
}

const IS_PUBLIC_KEY = "isPublic";
const ROLES_KEY = "roles";

/** Marks a route fully public (§18: Public operations). Class + method level. */
export const Public = (): MethodDecorator & ClassDecorator =>
  SetMetadata(IS_PUBLIC_KEY, true);

/** Restricts a route to the listed roles (§15.5). Class + method level. */
export const Roles = (...roles: AuthUser["role"][]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);

/** Route-handler param decorator: the verified {sub, role} of the caller. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser | undefined =>
    ctx.switchToHttp().getRequest<AuthedRequest>().user,
);

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const header = request.headers.authorization ?? "";
    const [scheme, token] = header.split(" ");

    if (!token || scheme !== "Bearer") {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Missing Bearer access token" });
    }

    let payload: { sub?: string; role?: string; typ?: string };
    try {
      payload = await this.jwt.verifyAsync(token, {
        secret: this.config.get<string>("JWT_ACCESS_SECRET"),
      });
    } catch {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Invalid or expired access token" });
    }

    // Refresh tokens must never authenticate API calls (§15.3).
    if (payload.typ === "refresh" || !payload.sub || !payload.role) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Invalid access token" });
    }

    request.user = { sub: payload.sub, role: payload.role as AuthUser["role"] };
    return true;
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<AuthUser["role"][]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!roles || roles.length === 0) return true;
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    if (!request.user) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Authentication required" });
    }
    if (!roles.includes(request.user.role)) {
      throw new ForbiddenException({ code: "FORBIDDEN", message: `Requires role: ${roles.join(" or ")}` });
    }
    return true;
  }
}
