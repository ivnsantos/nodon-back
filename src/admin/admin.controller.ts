import { Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AdminService } from './admin.service';
import { LoginAdminDto } from './dto/login-admin.dto';
import { JwtAdminGuard } from './guards/jwt-admin.guard';
import { PainelService } from './painel.service';

@Controller('admin')
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly painel: PainelService,
  ) {}

  @Post('login')
  login(@Body() dados: LoginAdminDto, @Req() req: any) {
    const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.ip).split(',')[0].trim();
    return this.adminService.login(dados, ip);
  }

  @Get('resumo')
  @UseGuards(JwtAdminGuard)
  resumo() {
    return this.painel.resumo();
  }

  @Get('contas')
  @UseGuards(JwtAdminGuard)
  contas(@Query() q: any) {
    return this.painel.contas(q);
  }

  @Get('pagamentos')
  @UseGuards(JwtAdminGuard)
  pagamentos(@Query() q: any) {
    return this.painel.pagamentos(q);
  }
}
