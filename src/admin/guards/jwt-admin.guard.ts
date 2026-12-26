import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

/** Só passa o token criado em /admin/login. O e-mail do token não conta: qualquer pessoa pode se cadastrar com um. */
@Injectable()
export class JwtAdminGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService) {}

  canActivate(context: ExecutionContext): boolean {
    const [tipo, token] = String(context.switchToHttp().getRequest().headers.authorization ?? '').split(' ');
    try {
      const dados = tipo === 'Bearer' ? this.jwtService.verify(token) : null;
      if (dados?.id === 'admin' && dados.isAdmin === true) return true;
    } catch {
      // token vencido ou inválido: cai no erro abaixo
    }
    throw new UnauthorizedException('Entre de novo no painel.');
  }
}
