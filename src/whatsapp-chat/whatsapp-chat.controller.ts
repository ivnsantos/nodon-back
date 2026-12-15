import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Post, Query, Req, Request, Res, UseGuards } from '@nestjs/common';
import { waitUntil } from '@vercel/functions';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CodigoVinculoDto, SimularMensagemDto } from './dto/whatsapp-chat.dto';
import { MetaApiService } from './meta-api.service';
import { WhatsAppChatService } from './whatsapp-chat.service';
import { lerWebhook } from './whatsapp-texto';

@Controller('whatsapp')
export class WhatsAppChatController {
  constructor(
    private readonly whatsapp: WhatsAppChatService,
    private readonly meta: MetaApiService,
  ) {}

  /** A Meta chama uma vez, ao cadastrar o webhook. */
  @Get('webhook')
  verificar(
    @Query('hub.mode') modo: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') desafio: string,
    @Res() res: any,
  ) {
    const ok = this.meta.verificacaoValida(modo, token);
    res
      .status(ok ? 200 : 403)
      .type('text/plain')
      .send(ok ? String(desafio ?? '') : 'Proibido');
  }

  @Post('webhook')
  receber(@Req() req: any, @Res() res: any) {
    if (!this.meta.assinaturaValida(req.rawBody, req.headers['x-hub-signature-256'])) {
      return res.status(401).json({ erro: 'Assinatura inválida.' });
    }
    // A Meta quer o 200 rápido; a resposta para a pessoa segue depois.
    if (this.meta.ativo) {
      for (const recebida of lerWebhook(req.body, this.meta.numeroId)) waitUntil(this.whatsapp.processar(recebida));
    }
    return res.status(200).json({ ok: true });
  }

  /** Conversa de teste, sem a Meta. Não existe em produção. */
  @Post('simular')
  @HttpCode(200)
  async simular(@Body() dados: SimularMensagemDto) {
    if (process.env.VERCEL || process.env.NODE_ENV === 'production' || this.meta.modo !== 'sandbox') throw new NotFoundException();
    const { midia, tipoMidia } = dados;
    return this.whatsapp.simular(
      dados.telefone,
      dados.texto ?? '',
      midia ? { tipo: tipoMidia ?? 'imagem', baixar: async () => midia } : undefined,
    );
  }

  @Get('conexao')
  @UseGuards(JwtAuthGuard)
  conexao(@Request() req) {
    return this.whatsapp.conexao(req.user.id);
  }

  @Delete('conexao')
  @UseGuards(JwtAuthGuard)
  desconectar(@Request() req) {
    return this.whatsapp.desconectar(req.user.id);
  }

  @Post('conexao/consultar')
  @HttpCode(200)
  consultar(@Body() { codigo }: CodigoVinculoDto) {
    return this.whatsapp.consultarCodigo(codigo);
  }

  @Post('conexao')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  conectar(@Request() req, @Body() { codigo }: CodigoVinculoDto) {
    return this.whatsapp.conectar(req.user.id, codigo);
  }
}
