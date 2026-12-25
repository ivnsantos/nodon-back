import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  Request,
  Headers,
  BadRequestException,
  Query,
  ParseIntPipe,
  DefaultValuePipe,
  HttpCode,
  ParseUUIDPipe,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { PastaDto } from './dto/pasta.dto';
import { MiniaturasDto } from '../galeria/dto/galeria.dto';
import { responderParte } from '../galeria/galeria.controller';
import { AnotacoesService } from './anotacoes.service';
import { CreateAnotacaoDto } from './dto/create-anotacao.dto';
import { UpdateAnotacaoDto } from './dto/update-anotacao.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ValidateResourceAccessGuard } from '../auth/guards/validate-resource-access.guard';
import { UserComumService } from '../users/services/user-comum.service';

@Controller('anotacoes')
@UseGuards(JwtAuthGuard)
export class AnotacoesController {
  constructor(
    private readonly anotacoesService: AnotacoesService,
    private readonly userComumService: UserComumService,
  ) {}

  private async clinica(req: any): Promise<string> {
    const userComumId = req.headers['x-user-comum-id'];
    if (userComumId) {
      const userComum = await this.userComumService.findById(userComumId);
      if (!userComum) throw new BadRequestException('UserComum não encontrado');
      return userComum.clienteMasterId;
    }
    const clienteMasterId = req.headers['x-cliente-master-id'];
    if (!clienteMasterId) throw new BadRequestException('Header X-Cliente-Master-Id ou X-User-Comum-Id é obrigatório');
    return clienteMasterId;
  }

  // Estas rotas vêm antes de ":id", para "pastas" não ser lido como id

  @Get('pastas')
  @UseGuards(ValidateResourceAccessGuard)
  async listarPastas(@Request() req) {
    return this.anotacoesService.listarPastas(await this.clinica(req), req.user.id, req.user.tipo);
  }

  @Post('pastas')
  @UseGuards(ValidateResourceAccessGuard)
  async criarPasta(@Request() req, @Body() dto: PastaDto) {
    return this.anotacoesService.criarPasta(dto, await this.clinica(req), req.user.id, req.user.tipo);
  }

  @Patch('pastas/:id')
  @UseGuards(ValidateResourceAccessGuard)
  async mudarPasta(@Request() req, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PastaDto) {
    return this.anotacoesService.mudarPasta(id, dto, await this.clinica(req), req.user.id, req.user.tipo);
  }

  @Delete('pastas/:id')
  @UseGuards(ValidateResourceAccessGuard)
  async apagarPasta(@Request() req, @Param('id', ParseUUIDPipe) id: string) {
    return this.anotacoesService.apagarPasta(id, await this.clinica(req), req.user.id, req.user.tipo);
  }

  @Post('miniaturas')
  @HttpCode(200)
  @UseGuards(ValidateResourceAccessGuard)
  async miniaturas(@Request() req, @Body() { ids }: MiniaturasDto) {
    return this.anotacoesService.miniaturas(ids, await this.clinica(req), req.user.id, req.user.tipo);
  }

  @Get('fotos/:id/partes/:n')
  @UseGuards(ValidateResourceAccessGuard)
  async parteDaFoto(@Request() req, @Param('id', ParseUUIDPipe) id: string, @Param('n', ParseIntPipe) n: number, @Res() res: Response) {
    responderParte(res, await this.anotacoesService.parteDaFoto(id, n, await this.clinica(req), req.user.id, req.user.tipo));
  }

  /**
   * Lista todas as anotações do cliente master
   */
  @Get()
  @UseGuards(ValidateResourceAccessGuard)
  async findAll(
    @Request() req,
    @Headers('x-cliente-master-id') clienteMasterIdHeader: string,
    @Headers('x-user-comum-id') userComumIdHeader: string,
    @Query('clienteMasterId') clienteMasterIdQuery: string | null,
    @Query('categoria') categoria?: string,
    @Query('ativo') ativo?: string,
    @Query('limit', new DefaultValuePipe(100), ParseIntPipe) limit?: number,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset?: number,
  ) {
    let clienteMasterId = clienteMasterIdHeader || clienteMasterIdQuery;

    if (userComumIdHeader) {
      const userComum = await this.userComumService.findById(userComumIdHeader);
      if (!userComum) {
        throw new BadRequestException('UserComum não encontrado');
      }
      clienteMasterId = userComum.clienteMasterId;
    }

    if (!clienteMasterId) {
      throw new BadRequestException(
        'Header X-Cliente-Master-Id ou X-User-Comum-Id é obrigatório, ou forneça clienteMasterId na query',
      );
    }

    const ativoBoolean = ativo === undefined ? undefined : ativo === 'true';

    return this.anotacoesService.findAll(
      clienteMasterId,
      req.user.id,
      req.user.tipo,
      categoria,
      ativoBoolean,
      limit,
      offset,
    );
  }

  /**
   * Busca uma anotação específica por ID
   */
  @Get(':id')
  @UseGuards(ValidateResourceAccessGuard)
  async findOne(
    @Param('id') id: string,
    @Headers('x-cliente-master-id') clienteMasterIdHeader: string,
    @Headers('x-user-comum-id') userComumIdHeader: string,
    @Query('clienteMasterId') clienteMasterIdQuery: string | null,
    @Request() req,
  ) {
    let clienteMasterId = clienteMasterIdHeader || clienteMasterIdQuery;

    if (userComumIdHeader) {
      const userComum = await this.userComumService.findById(userComumIdHeader);
      if (!userComum) {
        throw new BadRequestException('UserComum não encontrado');
      }
      clienteMasterId = userComum.clienteMasterId;
    }

    if (!clienteMasterId) {
      throw new BadRequestException(
        'Header X-Cliente-Master-Id ou X-User-Comum-Id é obrigatório, ou forneça clienteMasterId na query',
      );
    }

    return this.anotacoesService.findOne(id, clienteMasterId, req.user.id, req.user.tipo);
  }

  /**
   * Cria uma nova anotação
   */
  @Post()
  @UseGuards(ValidateResourceAccessGuard)
  async create(
    @Headers('x-cliente-master-id') clienteMasterIdHeader: string,
    @Headers('x-user-comum-id') userComumIdHeader: string,
    @Body() createAnotacaoDto: CreateAnotacaoDto,
    @Request() req,
  ) {
    let clienteMasterId = clienteMasterIdHeader;

    if (userComumIdHeader) {
      const userComum = await this.userComumService.findById(userComumIdHeader);
      if (!userComum) {
        throw new BadRequestException('UserComum não encontrado');
      }
      clienteMasterId = userComum.clienteMasterId;
    }

    if (!clienteMasterId) {
      throw new BadRequestException('Header X-Cliente-Master-Id ou X-User-Comum-Id é obrigatório');
    }

    return this.anotacoesService.create(createAnotacaoDto, clienteMasterId, req.user.id, req.user.tipo);
  }

  /**
   * Atualiza uma anotação existente
   */
  @Patch(':id')
  @UseGuards(ValidateResourceAccessGuard)
  async update(
    @Param('id') id: string,
    @Headers('x-cliente-master-id') clienteMasterIdHeader: string,
    @Headers('x-user-comum-id') userComumIdHeader: string,
    @Body() updateAnotacaoDto: UpdateAnotacaoDto,
    @Request() req,
  ) {
    let clienteMasterId = clienteMasterIdHeader;

    if (userComumIdHeader) {
      const userComum = await this.userComumService.findById(userComumIdHeader);
      if (!userComum) {
        throw new BadRequestException('UserComum não encontrado');
      }
      clienteMasterId = userComum.clienteMasterId;
    }

    if (!clienteMasterId) {
      throw new BadRequestException('Header X-Cliente-Master-Id ou X-User-Comum-Id é obrigatório');
    }

    return this.anotacoesService.update(id, updateAnotacaoDto, clienteMasterId, req.user.id, req.user.tipo);
  }

  /**
   * Exclui uma anotação (soft delete)
   */
  @Delete(':id')
  @UseGuards(ValidateResourceAccessGuard)
  async remove(
    @Param('id') id: string,
    @Headers('x-cliente-master-id') clienteMasterIdHeader: string,
    @Headers('x-user-comum-id') userComumIdHeader: string,
    @Request() req,
  ) {
    let clienteMasterId = clienteMasterIdHeader;

    if (userComumIdHeader) {
      const userComum = await this.userComumService.findById(userComumIdHeader);
      if (!userComum) {
        throw new BadRequestException('UserComum não encontrado');
      }
      clienteMasterId = userComum.clienteMasterId;
    }

    if (!clienteMasterId) {
      throw new BadRequestException('Header X-Cliente-Master-Id ou X-User-Comum-Id é obrigatório');
    }

    await this.anotacoesService.remove(id, clienteMasterId, req.user.id, req.user.tipo);
    return { message: 'Anotação excluída com sucesso' };
  }

  /**
   * Busca anotações por categoria
   */
  @Get('categoria/:categoria')
  @UseGuards(ValidateResourceAccessGuard)
  async findByCategoria(
    @Param('categoria') categoria: string,
    @Headers('x-cliente-master-id') clienteMasterIdHeader: string,
    @Headers('x-user-comum-id') userComumIdHeader: string,
    @Query('clienteMasterId') clienteMasterIdQuery: string | null,
    @Request() req,
  ) {
    let clienteMasterId = clienteMasterIdHeader || clienteMasterIdQuery;

    if (userComumIdHeader) {
      const userComum = await this.userComumService.findById(userComumIdHeader);
      if (!userComum) {
        throw new BadRequestException('UserComum não encontrado');
      }
      clienteMasterId = userComum.clienteMasterId;
    }

    if (!clienteMasterId) {
      throw new BadRequestException(
        'Header X-Cliente-Master-Id ou X-User-Comum-Id é obrigatório, ou forneça clienteMasterId na query',
      );
    }

    return this.anotacoesService.findByCategoria(categoria, clienteMasterId, req.user.id, req.user.tipo);
  }
}

