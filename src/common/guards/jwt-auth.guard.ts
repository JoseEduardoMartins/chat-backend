import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';

export type AuthUser = { id: number; email: string };

export type JwtPayload = { sub: number; email: string };

export const extractToken = (req: Request): string | undefined => {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7);

  const token = req.headers.token;
  return Array.isArray(token) ? token[0] : token;
};

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private jwtService: JwtService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const token = extractToken(req);

    if (!token) throw new UnauthorizedException(['Token não informado']);

    try {
      const payload = await this.jwtService.verifyAsync<JwtPayload>(token);
      (req as Request & { user: AuthUser }).user = {
        id: payload.sub,
        email: payload.email,
      };
      return true;
    } catch {
      throw new UnauthorizedException(['Sessão expirada, entre novamente']);
    }
  }
}
