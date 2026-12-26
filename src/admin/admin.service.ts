import { ForbiddenException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { LoginAdminDto } from './dto/login-admin.dto';
import { PainelService } from './painel.service';

const igual = (a: string, b: string) =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

@Injectable()
export class AdminService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly painel: PainelService,
  ) {}

  /** Entrada do dono: a senha fica na variável ADMIN_PASSWORD. O usuário é "admin", ou o que estiver em ADMIN_USER. */
  async login({ usuario, password }: LoginAdminDto, ip: string) {
    const { ADMIN_PASSWORD, JWT_SECRET } = process.env;
    const dono = (process.env.ADMIN_USER || 'admin').trim().toLowerCase();
    if (!ADMIN_PASSWORD || !JWT_SECRET) {
      throw new ForbiddenException('O acesso de administrador não está configurado.');
    }
    if (!(await this.painel.podeTentarEntrar(createHmac('sha256', JWT_SECRET).update(ip).digest('hex')))) {
      throw new HttpException('Muitas tentativas. Espere 15 minutos.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const certo = [
      igual(usuario.trim().toLowerCase(), dono),
      igual(password, ADMIN_PASSWORD),
    ];
    if (certo.includes(false)) throw new ForbiddenException('Usuário ou senha incorretos.');
    return { access_token: this.jwtService.sign({ id: 'admin', email: dono, tipo: 'admin', isAdmin: true }) };
  }
}
