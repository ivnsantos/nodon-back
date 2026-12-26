import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { randomBytes } from 'crypto';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { JwtAdminGuard } from './guards/jwt-admin.guard';
import { PainelService } from './painel.service';

@Module({
  imports: [
    JwtModule.registerAsync({
      // Sem JWT_SECRET ninguém entra: a chave sorteada não serve para assinar nada fora daqui
      useFactory: () => ({ secret: process.env.JWT_SECRET || randomBytes(32).toString('hex'), signOptions: { expiresIn: '24h' } }),
    }),
  ],
  controllers: [AdminController],
  providers: [AdminService, PainelService, JwtAdminGuard],
})
export class AdminModule {}
