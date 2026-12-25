import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { PLANO_MENSAL_ID, PLANO_TRIMESTRAL_ID } from './planos-chat';

const AJUSTE = 'ano-novo-2027';

/**
 * Coloca à venda o Mensal (R$ 39) e o Trimestral (R$ 79) e cria o cupom ANONOVO (25%).
 * Roda uma única vez por banco: depois disso, o que for mudado no painel fica como está.
 * Os planos antigos só saem de venda. Quem já assina continua com o mesmo plano, preço e limite.
 */
@Injectable()
export class AjusteAnoNovoService implements OnModuleInit {
  private readonly logger = new Logger(AjusteAnoNovoService.name);

  constructor(private readonly dataSource: DataSource) {}

  async onModuleInit() {
    try {
      await this.aplicar();
    } catch (erro: any) {
      // A transação desfaz tudo; a próxima inicialização tenta de novo.
      this.logger.error(`Ajuste ${AJUSTE} não aplicado: ${erro?.message}`);
    }
  }

  async aplicar(): Promise<boolean> {
    return this.dataSource.transaction(async (db) => {
      // Várias instâncias podem subir juntas: só uma passa daqui.
      await db.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [AJUSTE]);
      await db.query(
        `CREATE TABLE IF NOT EXISTS ajustes_aplicados (nome varchar PRIMARY KEY, aplicado_em timestamptz NOT NULL DEFAULT now())`,
      );
      const novo = await db.query(
        `INSERT INTO ajustes_aplicados (nome) VALUES ($1) ON CONFLICT DO NOTHING RETURNING nome`,
        [AJUSTE],
      );
      if (!novo.length) return false;

      await db.query(
        `INSERT INTO planos (id, nome, valor_original, valor_promocional, limite_analises, token_chat, ativo, descricao, ciclo) VALUES
           ($1, 'Mensal', 39, NULL, 0, 1500000, true, 'Cobrado todo mês', 1),
           ($2, 'Trimestral', 79, NULL, 0, 1500000, true, 'Cobrado a cada 3 meses', 3)
         ON CONFLICT (id) DO NOTHING`,
        [PLANO_MENSAL_ID, PLANO_TRIMESTRAL_ID],
      );
      await db.query(
        `UPDATE planos SET ativo = false WHERE id IN (
           '3aa6ec3e-be03-41f4-a0e6-46b52e4f1da7',
           '1503826a-ee30-4fa9-9955-c77d11fe44ed',
           'c1da18c0-4c6d-4cf4-b9a4-d1a3bb439ad9')`,
      );
      await db.query(
        `INSERT INTO coupons (name, campaign_name, discount_value, active)
         SELECT 'ANONOVO', 'Ano Novo 2027', 25, true
         WHERE NOT EXISTS (SELECT 1 FROM coupons WHERE name = 'ANONOVO')`,
      );
      this.logger.log(`Ajuste ${AJUSTE} aplicado`);
      return true;
    });
  }
}
