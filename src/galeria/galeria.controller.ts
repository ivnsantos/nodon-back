import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Request, Res, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AlbumDto, CriarItemDto, MiniaturasDto, MoverItemDto } from './dto/galeria.dto';
import { GaleriaService, TAMANHO_DA_PARTE } from './galeria.service';

export function responderParte(res: Response, { mime, conteudo }: { mime: string; conteudo: Buffer }) {
  res.set({
    'Content-Type': mime,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Content-Disposition': 'attachment',
    'Cache-Control': 'private, max-age=86400',
  });
  res.send(conteudo);
}

/** Fotos e arquivos da pessoa. Cada um vê só os seus. */
@Controller('galeria')
@UseGuards(JwtAuthGuard)
export class GaleriaController {
  constructor(private readonly galeria: GaleriaService) {}

  @Get()
  listar(@Request() req) {
    return this.galeria.listar(req.user.id);
  }

  @Post()
  criar(@Request() req, @Body() dto: CriarItemDto) {
    return this.galeria.criar(req.user.id, dto);
  }

  @Post('miniaturas')
  @HttpCode(200)
  miniaturas(@Request() req, @Body() { ids }: MiniaturasDto) {
    return this.galeria.miniaturas(req.user.id, ids);
  }

  @Post('albuns')
  criarAlbum(@Request() req, @Body() { nome }: AlbumDto) {
    return this.galeria.criarAlbum(req.user.id, nome);
  }

  @Patch('albuns/:id')
  renomearAlbum(@Request() req, @Param('id', ParseUUIDPipe) id: string, @Body() { nome }: AlbumDto) {
    return this.galeria.renomearAlbum(req.user.id, id, nome);
  }

  @Delete('albuns/:id')
  apagarAlbum(@Request() req, @Param('id', ParseUUIDPipe) id: string) {
    return this.galeria.apagarAlbum(req.user.id, id);
  }

  @Post(':id/partes/:n')
  // +1: o leitor recusa o arquivo que tem exatamente o tamanho do limite
  @UseInterceptors(FileInterceptor('parte', { limits: { fileSize: TAMANHO_DA_PARTE + 1 } }))
  enviarParte(@Request() req, @Param('id', ParseUUIDPipe) id: string, @Param('n', ParseIntPipe) n: number, @UploadedFile() parte: any) {
    if (!parte) throw new BadRequestException('Nenhum arquivo foi enviado');
    return this.galeria.receberParte(req.user.id, id, n, parte.buffer);
  }

  @Get(':id/partes/:n')
  async lerParte(@Request() req, @Param('id', ParseUUIDPipe) id: string, @Param('n', ParseIntPipe) n: number, @Res() res: Response) {
    responderParte(res, await this.galeria.lerParte(req.user.id, id, n));
  }

  @Patch(':id')
  mover(@Request() req, @Param('id', ParseUUIDPipe) id: string, @Body() { albumId }: MoverItemDto) {
    return this.galeria.mover(req.user.id, id, albumId);
  }

  @Delete(':id')
  apagar(@Request() req, @Param('id', ParseUUIDPipe) id: string) {
    return this.galeria.apagar(req.user.id, id);
  }
}
