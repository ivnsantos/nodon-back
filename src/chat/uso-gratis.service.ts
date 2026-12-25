import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHmac } from 'crypto';
import { Repository } from 'typeorm';
import { ChatContador } from './entities/contador.entity';

// Mesmo funil do Severino: visitante (poucas perguntas) → conta grátis (perguntas por dia) → plano.
export const PERGUNTAS_VISITANTE = 5;
export const PERGUNTAS_GRATIS_DIA = 5;
const VISITANTE_POR_IP = 75; // por dia: uma faculdade inteira pode dividir o mesmo IP
const VISITANTES_POR_DIA = 2000; // teto do site todo, para um ataque não virar conta alta
const DIA = 86400;

export type Estagio = 'visitante' | 'cadastro' | 'gratis' | 'planos' | 'pago';
/** ok: pode responder. estagio: onde a pessoa fica depois desta pergunta. desfazer: devolve a pergunta se deu errado. */
export type Reserva = { ok: boolean; estagio: Estagio; desfazer: () => Promise<void> };

const hojeNoBrasil = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

/** Mensagens que vêm do navegador: só o que é conversa, em tamanho limitado. */
export const limparConversa = (lista: unknown, max: number, letras: number) =>
  (Array.isArray(lista) ? lista : [])
    .filter((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-max)
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content.slice(0, letras) as string }));

@Injectable()
export class UsoGratisService {
  constructor(@InjectRepository(ChatContador) private readonly contadores: Repository<ChatContador>) {}

  private async contar(chave: string, segundos: number, soma = 1): Promise<number> {
    const [linha] = await this.contadores.query(
      `INSERT INTO chat_contadores AS c (chave, total, expira_em) VALUES ($1, greatest($2::int, 0), now() + $3 * interval '1 second')
       ON CONFLICT (chave) DO UPDATE SET
         total = CASE WHEN c.expira_em < now() THEN greatest($2::int, 0) ELSE greatest(c.total + $2::int, 0) END,
         expira_em = CASE WHEN c.expira_em < now() THEN excluded.expira_em ELSE c.expira_em END
       RETURNING total`,
      [chave, soma, segundos],
    );
    return linha.total;
  }

  private async usado(chave: string): Promise<number> {
    const [linha] = await this.contadores.query('SELECT total FROM chat_contadores WHERE chave = $1 AND expira_em > now()', [chave]);
    return linha?.total ?? 0;
  }

  // ---------- Visitante ----------

  async estagioDoVisitante(id: string): Promise<Estagio> {
    return (await this.usado(`visitante:${id}`)) >= PERGUNTAS_VISITANTE ? 'cadastro' : 'visitante';
  }

  async reservarVisitante(id: string, ip: string): Promise<Reserva> {
    // O IP não fica guardado, só um código dele
    const codigo = createHmac('sha256', process.env.JWT_SECRET || 'nodon').update(ip).digest('hex');
    const chaves: [string, number, number][] = [
      [`visitante:${id}`, PERGUNTAS_VISITANTE, 180 * DIA],
      [`visitante-ip:${codigo}`, VISITANTE_POR_IP, DIA],
      [`visitantes:${hojeNoBrasil()}`, VISITANTES_POR_DIA, 2 * DIA],
    ];
    const totais: number[] = [];
    for (const [chave, , segundos] of chaves) totais.push(await this.contar(chave, segundos));
    const desfazer = async () => {
      for (const [chave, , segundos] of chaves) await this.contar(chave, segundos, -1);
    };
    if (totais.some((total, i) => total > chaves[i][1])) {
      await desfazer();
      return { ok: false, estagio: 'cadastro', desfazer: async () => {} };
    }
    // Uma vez por dia, na primeira pergunta, apaga o que já venceu
    if (totais[2] === 1) await this.contadores.query('DELETE FROM chat_contadores WHERE expira_em < now()');
    return { ok: true, estagio: totais[0] >= PERGUNTAS_VISITANTE ? 'cadastro' : 'visitante', desfazer };
  }

  // ---------- Conta ----------

  /** Plano ativo da própria pessoa ou da clínica em que ela trabalha. */
  async temPlano(userId: string): Promise<boolean> {
    const linhas = await this.contadores.query(
      `SELECT 1 FROM subscriptions s WHERE s.status = 'ACTIVE' AND s.plano_id IS NOT NULL AND s.user_id::text IN (
         SELECT $1::text
         UNION SELECT id::text FROM clientes_master WHERE user_id::text = $1::text
         UNION SELECT cliente_master_id::text FROM usuarios WHERE user_id::text = $1::text AND ativo
       ) LIMIT 1`,
      [userId],
    );
    return linhas.length > 0;
  }

  private chaveDoDia = (userId: string) => `gratis:${userId}:${hojeNoBrasil()}`;

  /** Quantas perguntas grátis a conta já fez hoje, somando site e WhatsApp. Voltam no dia seguinte. */
  usadasHoje(userId: string): Promise<number> {
    return this.usado(this.chaveDoDia(userId));
  }

  async estagioDaConta(userId: string): Promise<Estagio> {
    if (await this.temPlano(userId)) return 'pago';
    return (await this.usadasHoje(userId)) >= PERGUNTAS_GRATIS_DIA ? 'planos' : 'gratis';
  }

  // Conta antes de responder: abrir várias abas não rende perguntas a mais.
  async reservarConta(userId: string): Promise<Reserva> {
    if (await this.temPlano(userId)) return { ok: true, estagio: 'pago', desfazer: async () => {} };
    const chave = this.chaveDoDia(userId);
    const total = await this.contar(chave, 2 * DIA);
    const desfazer = async () => {
      await this.contar(chave, 2 * DIA, -1);
    };
    if (total > PERGUNTAS_GRATIS_DIA) {
      await desfazer();
      return { ok: false, estagio: 'planos', desfazer: async () => {} };
    }
    return { ok: true, estagio: total >= PERGUNTAS_GRATIS_DIA ? 'planos' : 'gratis', desfazer };
  }

  async podeImportar(userId: string): Promise<boolean> {
    return (await this.contar(`importar:${userId}`, DIA)) <= 5;
  }
}
