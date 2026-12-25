import { BadRequestException, ConflictException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { In, LessThan, Repository } from 'typeorm';
import { Assinatura } from '../assinaturas/entities/assinatura.entity';
import { StorageService } from '../storage/storage.service';
import { ClienteMaster } from '../users/entities/cliente-master.entity';
import { UserComum } from '../users/entities/user-comum.entity';
import { CriarItemDto } from './dto/galeria.dto';
import { GaleriaAlbum } from './entities/galeria-album.entity';
import { GaleriaItem } from './entities/galeria-item.entity';

const MB = 1024 * 1024;
const MAX_ARQUIVO = 25 * MB;
const ESPACO = { pago: 200 * MB, gratis: 20 * MB };
const MAX_ALBUNS = 100;
/** A Vercel recusa pedidos acima de 4,5 MB: o arquivo vai e volta em partes deste tamanho. */
export const TAMANHO_DA_PARTE = 3 * MB;

const TIPOS: Record<string, string> = {
  jpg: 'image/jpeg',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/plain',
  csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

const publico = ({ id, albumId, tipo, nome, mime, tamanho, partes, createdAt }: GaleriaItem) => ({
  id, albumId, tipo, nome, mime, tamanho, partes, createdAt,
});

@Injectable()
export class GaleriaService {
  constructor(
    @InjectRepository(GaleriaItem) private readonly itens: Repository<GaleriaItem>,
    @InjectRepository(GaleriaAlbum) private readonly albuns: Repository<GaleriaAlbum>,
    @InjectRepository(Assinatura) private readonly assinaturas: Repository<Assinatura>,
    @InjectRepository(ClienteMaster) private readonly masters: Repository<ClienteMaster>,
    @InjectRepository(UserComum) private readonly comuns: Repository<UserComum>,
    private readonly storage: StorageService,
  ) {}

  async listar(userId: string) {
    const [itens, albuns, espaco] = await Promise.all([
      this.itens.find({ where: { userId, pronto: true }, order: { createdAt: 'DESC' }, take: 2000 }),
      this.albuns.find({ where: { userId }, order: { nome: 'ASC' } }),
      this.espacoDe(userId),
    ]);
    return {
      itens: itens.map(publico),
      albuns: albuns.map(({ id, nome }) => ({ id, nome })),
      usado: itens.reduce((total, i) => total + i.tamanho, 0),
      espaco,
    };
  }

  // ---------- Envio: reserva o espaço e recebe as partes na ordem ----------

  async criar(userId: string, dto: CriarItemDto) {
    const extensao = dto.nome.split('.').pop()!.toLowerCase();
    const mime = TIPOS[extensao];
    if (!mime) throw new BadRequestException('Envie foto, PDF, Word (.docx), Excel (.xlsx) ou texto.');
    if (dto.tamanho > MAX_ARQUIVO) throw new PayloadTooLargeException('Cada arquivo da galeria pode ter até 25 MB.');
    const albumId = dto.albumId ? (await this.album(userId, dto.albumId)).id : null;
    await this.limparInterrompidos(userId);

    const espaco = await this.espacoDe(userId);
    const item = await this.itens.manager.transaction(async (tx) => {
      // Trava por pessoa: dois envios juntos não passam do espaço
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`galeria:${userId}`]);
      const [{ usado }] = await tx.query(
        `SELECT coalesce(sum(tamanho), 0)::float8 AS usado FROM galeria_itens
         WHERE user_id = $1 AND (pronto OR created_at > now() - interval '20 minutes')`,
        [userId],
      );
      if (usado + dto.tamanho > espaco) {
        throw new PayloadTooLargeException(`Sua galeria está cheia (${espaco / MB} MB). Apague algum item para guardar outro.`);
      }
      return tx.save(
        tx.create(GaleriaItem, {
          userId,
          albumId,
          tipo: extensao === 'jpg' ? 'foto' : 'arquivo',
          nome: dto.nome,
          mime,
          tamanho: dto.tamanho,
          partes: Math.ceil(dto.tamanho / TAMANHO_DA_PARTE),
          miniatura: dto.miniatura ?? null,
          caminho: `galeria/${randomUUID()}`,
        }),
      );
    });
    return { ...publico(item), tamanhoDaParte: TAMANHO_DA_PARTE };
  }

  async receberParte(userId: string, id: string, n: number, conteudo: Buffer) {
    const item = await this.itens.findOne({ where: { id, userId }, select: this.comCaminho() });
    if (!item || item.pronto) throw new NotFoundException('Este envio não existe mais.');
    const esperado = Math.min(TAMANHO_DA_PARTE, item.tamanho - n * TAMANHO_DA_PARTE);
    if (n < 0 || n > item.recebidas || conteudo.length !== esperado) throw new BadRequestException('O envio falhou no meio. Tente de novo.');

    await this.storage.guardarPrivado(`${item.caminho}/${n}`, conteudo, item.mime);
    if (n === item.recebidas) {
      const pronto = n + 1 === item.partes;
      await this.itens.update({ id, recebidas: n }, { recebidas: n + 1, pronto });
      item.pronto = pronto;
    }
    return { ...publico(item), pronto: item.pronto };
  }

  /** Foto que já está no servidor (WhatsApp). Sem miniatura: a tela abre a própria foto. */
  async guardarFoto(userId: string, conteudo: Buffer, nome: string) {
    const item = await this.criar(userId, { nome, tamanho: conteudo.length });
    for (let n = 0; n < item.partes; n++) {
      await this.receberParte(userId, item.id, n, conteudo.subarray(n * TAMANHO_DA_PARTE, (n + 1) * TAMANHO_DA_PARTE));
    }
  }

  // ---------- Leitura ----------

  /** Sem clienteMasterId: só o dono. Com ele: também quem é da clínica, se a foto estiver numa anotação dela. */
  async lerParte(userId: string, id: string, n: number, clienteMasterId?: string) {
    const consulta = this.visiveis([id], userId, clienteMasterId).addSelect('g.caminho');
    const item = await consulta.getOne();
    if (!item || n < 0 || n >= item.partes) throw new NotFoundException('Este item não existe mais.');
    return { mime: item.mime, conteudo: await this.storage.lerPrivado(`${item.caminho}/${n}`) };
  }

  async miniaturas(userId: string, ids: string[], clienteMasterId?: string): Promise<Record<string, string | null>> {
    if (!ids.length) return {};
    const itens = await this.visiveis(ids, userId, clienteMasterId).addSelect('g.miniatura').getMany();
    return Object.fromEntries(itens.map((i) => [i.id, i.miniatura]));
  }

  private visiveis(ids: string[], userId: string, clienteMasterId?: string) {
    const consulta = this.itens.createQueryBuilder('g').where('g.id IN (:...ids) AND g.pronto', { ids });
    return clienteMasterId
      ? consulta.andWhere(
          `(g.user_id = :userId OR EXISTS (SELECT 1 FROM anotacoes a WHERE a.cliente_master_id = :clienteMasterId AND a.ativo AND jsonb_exists(a.fotos, g.id::text)))`,
          { userId, clienteMasterId },
        )
      : consulta.andWhere('g.user_id = :userId', { userId });
  }

  /** Das fotos pedidas, as que existem e são da pessoa. Mantém a ordem. */
  async fotosDaPessoa(userId: string, ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const achadas = new Set((await this.itens.find({ where: { id: In(ids), userId, tipo: 'foto', pronto: true }, select: { id: true } })).map((i) => i.id));
    return ids.filter((id) => achadas.has(id));
  }

  async existentes(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    return new Set((await this.itens.find({ where: { id: In(ids), pronto: true }, select: { id: true } })).map((i) => i.id));
  }

  // ---------- Organização ----------

  async mover(userId: string, id: string, albumId: string | null) {
    const item = await this.itens.findOneBy({ id, userId, pronto: true });
    if (!item) throw new NotFoundException('Este item não existe mais.');
    item.albumId = albumId ? (await this.album(userId, albumId)).id : null;
    await this.itens.update({ id }, { albumId: item.albumId });
    return publico(item);
  }

  async apagar(userId: string, id: string) {
    const item = await this.itens.findOne({ where: { id, userId }, select: this.comCaminho() });
    if (!item) throw new NotFoundException('Este item não existe mais.');
    await this.apagarItem(item);
    return { ok: true };
  }

  async criarAlbum(userId: string, nome: string) {
    nome = await this.nomeLivre(userId, nome);
    if ((await this.albuns.countBy({ userId })) >= MAX_ALBUNS) throw new BadRequestException(`Você chegou a ${MAX_ALBUNS} álbuns.`);
    const album = await this.albuns.save(this.albuns.create({ userId, nome }));
    return { id: album.id, nome };
  }

  async renomearAlbum(userId: string, id: string, nome: string) {
    await this.album(userId, id);
    nome = await this.nomeLivre(userId, nome, id);
    await this.albuns.update({ id }, { nome });
    return { id, nome };
  }

  async apagarAlbum(userId: string, id: string) {
    await this.album(userId, id);
    await this.albuns.delete({ id });
    return { ok: true };
  }

  private async album(userId: string, id: string) {
    const album = await this.albuns.findOneBy({ id, userId });
    if (!album) throw new NotFoundException('Este álbum não existe mais.');
    return album;
  }

  private async nomeLivre(userId: string, nome: string, menosEste?: string) {
    nome = nome.trim();
    const igual = await this.albuns.createQueryBuilder('a').where('a.user_id = :userId AND lower(a.nome) = lower(:nome)', { userId, nome }).getOne();
    if (igual && igual.id !== menosEste) throw new ConflictException('Você já tem um álbum com esse nome.');
    return nome;
  }

  private async apagarItem(item: GaleriaItem) {
    await this.storage.apagarPrivado(Array.from({ length: item.partes }, (_, n) => `${item.caminho}/${n}`));
    await this.itens.delete({ id: item.id });
  }

  private async limparInterrompidos(userId: string) {
    const ontem = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const velhos = await this.itens.find({ where: { userId, pronto: false, createdAt: LessThan(ontem) }, select: this.comCaminho(), take: 20 });
    for (const item of velhos) await this.apagarItem(item).catch((e) => console.error(`[galeria] limpeza: ${e.message}`));
  }

  private comCaminho() {
    return { id: true, userId: true, albumId: true, tipo: true, nome: true, mime: true, tamanho: true, partes: true, recebidas: true, pronto: true, caminho: true, createdAt: true } as const;
  }

  private async espacoDe(userId: string) {
    const [masters, comuns] = await Promise.all([
      this.masters.find({ where: { userId, ativo: true }, select: { id: true } }),
      this.comuns.find({ where: { userId, ativo: true, status: 'ativo' } }),
    ]);
    const ids = [...masters.map((m) => m.id), ...comuns.map((c) => c.clienteMasterId)];
    const ativas = ids.length ? await this.assinaturas.find({ where: { userId: In(ids), status: 'ACTIVE' } }) : [];
    return ativas.some((a) => a.planoId) ? ESPACO.pago : ESPACO.gratis;
  }
}
