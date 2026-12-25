import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, FindOptionsWhere } from 'typeorm';
import { Anotacao, CategoriaAnotacao } from './entities/anotacao.entity';
import { AnotacaoPasta } from './entities/anotacao-pasta.entity';
import { PastaDto } from './dto/pasta.dto';
import { GaleriaService } from '../galeria/galeria.service';
import { CreateAnotacaoDto } from './dto/create-anotacao.dto';
import { UpdateAnotacaoDto } from './dto/update-anotacao.dto';
import { ClientesMasterService } from '../users/clientes-master.service';
import { UserComumService } from '../users/services/user-comum.service';

@Injectable()
export class AnotacoesService {
  constructor(
    @InjectRepository(Anotacao)
    private anotacaoRepository: Repository<Anotacao>,
    @Inject(forwardRef(() => ClientesMasterService))
    private clientesMasterService: ClientesMasterService,
    private userComumService: UserComumService,
    @InjectRepository(AnotacaoPasta)
    private pastaRepository: Repository<AnotacaoPasta>,
    private galeria: GaleriaService,
  ) {}

  // ---------- Pastas: da clínica, como as anotações. Só quem criou muda ou apaga. ----------

  async listarPastas(clienteMasterId: string, userId: string, userTipo: string) {
    await this.verificarPermissao(userId, userTipo, clienteMasterId);
    const pastas = await this.pastaRepository.find({ where: { clienteMasterId }, order: { nome: 'ASC' } });
    return pastas.map((p) => this.pastaPublica(p, userId));
  }

  async criarPasta(dto: PastaDto, clienteMasterId: string, userId: string, userTipo: string) {
    await this.verificarPermissao(userId, userTipo, clienteMasterId);
    const nome = await this.nomeDePasta(dto.nome, clienteMasterId);
    if ((await this.pastaRepository.countBy({ clienteMasterId })) >= 200) throw new BadRequestException('Você chegou a 200 pastas.');
    return this.pastaPublica(await this.pastaRepository.save(this.pastaRepository.create({ clienteMasterId, userId, nome, cor: dto.cor })), userId);
  }

  async mudarPasta(id: string, dto: PastaDto, clienteMasterId: string, userId: string, userTipo: string) {
    await this.verificarPermissao(userId, userTipo, clienteMasterId);
    const pasta = await this.pastaDe(id, clienteMasterId, userId);
    pasta.nome = await this.nomeDePasta(dto.nome, clienteMasterId, id);
    pasta.cor = dto.cor;
    return this.pastaPublica(await this.pastaRepository.save(pasta), userId);
  }

  async apagarPasta(id: string, clienteMasterId: string, userId: string, userTipo: string) {
    await this.verificarPermissao(userId, userTipo, clienteMasterId);
    await this.pastaDe(id, clienteMasterId, userId);
    await this.pastaRepository.delete({ id });
    return { ok: true };
  }

  private pastaPublica({ id, nome, cor, userId: dono }: AnotacaoPasta, userId: string) {
    return { id, nome, cor, minha: dono === userId };
  }

  private async pastaDe(id: string, clienteMasterId: string, criador?: string) {
    const pasta = await this.pastaRepository.findOneBy({ id, clienteMasterId });
    if (!pasta) throw new NotFoundException('Esta pasta não existe mais.');
    if (criador && pasta.userId !== criador) throw new ForbiddenException('Só quem criou a pasta pode mudar ou apagar.');
    return pasta;
  }

  private async nomeDePasta(nome: string, clienteMasterId: string, menosEsta?: string) {
    nome = nome.trim();
    const igual = await this.pastaRepository
      .createQueryBuilder('p')
      .where('p.cliente_master_id = :clienteMasterId AND lower(p.nome) = lower(:nome)', { clienteMasterId, nome })
      .getOne();
    if (igual && igual.id !== menosEsta) throw new ConflictException('Já existe uma pasta com esse título.');
    return nome;
  }

  // ---------- Fotos: ficam na galeria de quem escreveu; quem é da clínica vê pela anotação ----------

  async miniaturas(ids: string[], clienteMasterId: string, userId: string, userTipo: string) {
    await this.verificarPermissao(userId, userTipo, clienteMasterId);
    return this.galeria.miniaturas(userId, ids, clienteMasterId);
  }

  async parteDaFoto(id: string, n: number, clienteMasterId: string, userId: string, userTipo: string) {
    await this.verificarPermissao(userId, userTipo, clienteMasterId);
    return this.galeria.lerParte(userId, id, n, clienteMasterId);
  }

  private conferirConteudo({ titulo, conteudo, fotos }: Anotacao) {
    if (!titulo.trim() && (conteudo.trim() || !fotos?.length)) throw new BadRequestException('Preencha o título.');
    if (!conteudo.trim() && !fotos?.length) throw new BadRequestException('Escreva alguma coisa ou coloque uma foto.');
  }

  /** Só mostra as fotos que ainda existem na galeria. */
  private async comFotos(anotacoes: Anotacao[]): Promise<Anotacao[]> {
    const existem = await this.galeria.existentes([...new Set(anotacoes.flatMap((a) => a.fotos ?? []))]);
    for (const a of anotacoes) a.fotos = (a.fotos ?? []).filter((id) => existem.has(id));
    return anotacoes;
  }


  /**
   * Verifica se o usuário tem permissão para acessar o cliente master
   */
  private async verificarPermissao(userId: string, userTipo: string, clienteMasterId: string): Promise<void> {
    if (userTipo === 'master') {
      const clientesMaster = await this.clientesMasterService.findByUserId(userId);
      const temAcesso = clientesMaster.some((cm) => cm.id === clienteMasterId);
      if (!temAcesso) {
        throw new ForbiddenException('Você não tem permissão para acessar este recurso');
      }
    } else {
      const usuariosComuns = await this.userComumService.findByUserId(userId);
      const temAcesso = usuariosComuns.some((uc) => uc.clienteMasterId === clienteMasterId);
      if (!temAcesso) {
        throw new ForbiddenException('Você não tem permissão para acessar este recurso');
      }
    }
  }

  /**
   * Verifica se o usuário é o criador da anotação
   */
  private async verificarOwnership(anotacaoId: string, userId: string): Promise<Anotacao> {
    const anotacao = await this.anotacaoRepository.findOne({
      where: { id: anotacaoId },
    });

    if (!anotacao) {
      throw new NotFoundException('Anotação não encontrada');
    }

    if (anotacao.userId !== userId) {
      throw new ForbiddenException('Você não tem permissão para atualizar esta anotação');
    }

    return anotacao;
  }

  /**
   * Lista todas as anotações do cliente master
   */
  async findAll(
    clienteMasterId: string,
    userId: string,
    userTipo: string,
    categoria?: string,
    ativo?: boolean,
    limit: number = 100,
    offset: number = 0,
  ): Promise<{ data: Anotacao[]; pagination: { total: number; limit: number; offset: number } }> {
    await this.verificarPermissao(userId, userTipo, clienteMasterId);

    const where: FindOptionsWhere<Anotacao> = { clienteMasterId };

    // Filtrar por categoria se fornecido
    if (categoria) {
      where.categoria = categoria as CategoriaAnotacao;
    }

    // Filtrar por ativo (default: true)
    if (ativo !== undefined) {
      where.ativo = ativo;
    } else {
      where.ativo = true; // Por padrão, retorna apenas ativas
    }

    const [anotacoes, total] = await this.anotacaoRepository.findAndCount({
      where,
      order: { createdAt: 'DESC' },
      take: limit,
      skip: offset,
    });

    return {
      data: await this.comFotos(anotacoes),
      pagination: {
        total,
        limit,
        offset,
      },
    };
  }

  /**
   * Busca uma anotação específica por ID
   */
  async findOne(id: string, clienteMasterId: string, userId: string, userTipo: string): Promise<Anotacao> {
    await this.verificarPermissao(userId, userTipo, clienteMasterId);

    const anotacao = await this.anotacaoRepository.findOne({
      where: { id, clienteMasterId },
    });

    if (!anotacao) {
      throw new NotFoundException('Anotação não encontrada');
    }

    return (await this.comFotos([anotacao]))[0];
  }

  /**
   * Cria uma nova anotação
   */
  async create(
    createAnotacaoDto: CreateAnotacaoDto,
    clienteMasterId: string,
    userId: string,
    userTipo: string,
  ): Promise<Anotacao> {
    await this.verificarPermissao(userId, userTipo, clienteMasterId);

    const anotacao = new Anotacao();
    anotacao.clienteMasterId = clienteMasterId;
    anotacao.userId = userId;
    anotacao.titulo = createAnotacaoDto.titulo;
    anotacao.conteudo = createAnotacaoDto.conteudo;
    anotacao.conteudoHTML = createAnotacaoDto.conteudoHTML;
    anotacao.categoria = createAnotacaoDto.categoria;
    anotacao.cor = createAnotacaoDto.cor;
    anotacao.ativo = true;
    anotacao.pastaId = createAnotacaoDto.pastaId ? (await this.pastaDe(createAnotacaoDto.pastaId, clienteMasterId)).id : null;
    anotacao.fotos = await this.galeria.fotosDaPessoa(userId, [...new Set(createAnotacaoDto.fotos ?? [])]);
    this.conferirConteudo(anotacao);

    return this.anotacaoRepository.save(anotacao);
  }

  /**
   * Atualiza uma anotação existente
   */
  async update(
    id: string,
    updateAnotacaoDto: UpdateAnotacaoDto,
    clienteMasterId: string,
    userId: string,
    userTipo: string,
  ): Promise<Anotacao> {
    await this.verificarPermissao(userId, userTipo, clienteMasterId);

    // Verificar se o usuário é o criador
    const anotacao = await this.verificarOwnership(id, userId);

    // Verificar se a anotação pertence ao cliente master
    if (anotacao.clienteMasterId !== clienteMasterId) {
      throw new ForbiddenException('Você não tem permissão para atualizar esta anotação');
    }

    // Atualizar campos fornecidos
    if (updateAnotacaoDto.titulo !== undefined) {
      anotacao.titulo = updateAnotacaoDto.titulo;
    }
    if (updateAnotacaoDto.conteudo !== undefined) {
      anotacao.conteudo = updateAnotacaoDto.conteudo;
    }
    if (updateAnotacaoDto.conteudoHTML !== undefined) {
      anotacao.conteudoHTML = updateAnotacaoDto.conteudoHTML;
    }
    if (updateAnotacaoDto.categoria !== undefined) {
      anotacao.categoria = updateAnotacaoDto.categoria;
    }
    if (updateAnotacaoDto.cor !== undefined) {
      anotacao.cor = updateAnotacaoDto.cor;
    }
    if (updateAnotacaoDto.ativo !== undefined) {
      anotacao.ativo = updateAnotacaoDto.ativo;
    }
    if (updateAnotacaoDto.pastaId !== undefined) {
      anotacao.pastaId = updateAnotacaoDto.pastaId ? (await this.pastaDe(updateAnotacaoDto.pastaId, clienteMasterId)).id : null;
    }
    if (updateAnotacaoDto.fotos !== undefined) {
      anotacao.fotos = await this.galeria.fotosDaPessoa(userId, [...new Set(updateAnotacaoDto.fotos)]);
    }
    this.conferirConteudo(anotacao);

    return this.anotacaoRepository.save(anotacao);
  }

  /**
   * Exclui uma anotação (soft delete)
   */
  async remove(id: string, clienteMasterId: string, userId: string, userTipo: string): Promise<void> {
    await this.verificarPermissao(userId, userTipo, clienteMasterId);

    // Verificar se o usuário é o criador
    const anotacao = await this.verificarOwnership(id, userId);

    // Verificar se a anotação pertence ao cliente master
    if (anotacao.clienteMasterId !== clienteMasterId) {
      throw new ForbiddenException('Você não tem permissão para excluir esta anotação');
    }

    // Soft delete: marcar como inativo
    anotacao.ativo = false;
    await this.anotacaoRepository.save(anotacao);
  }

  /**
   * Busca anotações por categoria
   */
  async findByCategoria(
    categoria: string,
    clienteMasterId: string,
    userId: string,
    userTipo: string,
  ): Promise<Anotacao[]> {
    await this.verificarPermissao(userId, userTipo, clienteMasterId);

    const anotacoes = await this.anotacaoRepository.find({
      where: {
        clienteMasterId,
        categoria: categoria as CategoriaAnotacao,
        ativo: true,
      },
      order: { createdAt: 'DESC' },
    });
    return this.comFotos(anotacoes);
  }
}

