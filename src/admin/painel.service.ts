import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

// Números do /admin, só de leitura. Assinatura e pagamento de teste ficam de fora.
const HOJE = `(now() AT TIME ZONE 'America/Sao_Paulo')::date`;
const ESTE_MES = `date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo')`;
// As datas de criação são gravadas sem fuso, no horário do banco
const local = (coluna: string) =>
  `(${coluna} AT TIME ZONE current_setting('TimeZone') AT TIME ZONE 'America/Sao_Paulo')`;
const mes = (valor: string) => `date_trunc('month', ${valor})`;

const PAGA = `('paid', 'confirmed', 'received', 'captured')`;
const PLANOS_TESTE = `('677c76e6-0ab0-4626-87bd-23f13ad2cd76', 'ca772fbf-d9c7-4ef7-9f6c-84e535c393f0')`;

/** Cobranças reais, com o dono e se é a primeira compra ou renovação. */
const PAGAMENTOS = `pagamentos AS (
  SELECT c.id, c.value::float8 AS valor, c.pagar_me_order_id AS pedido, c.plano_id, c.due_date, c.dados_assinatura,
    coalesce(cm.user_id::text, cs.user_id::text) AS dono, ${local('c.created_at')} AS criado,
    coalesce(c.payment_date::timestamp, ${local('c.created_at')}) AS pago_em,
    CASE WHEN lower(trim(c.status)) IN ${PAGA} THEN 'paga'
      WHEN lower(trim(c.status)) IN ('processing', 'pending') THEN 'processando'
      WHEN lower(trim(c.status)) IN ('refunded', 'chargedback') THEN 'estornada' ELSE 'recusada' END AS situacao,
    c.assinatura_id IS NOT NULL AND EXISTS (SELECT 1 FROM cobrancas a WHERE a.assinatura_id = c.assinatura_id
      AND a.created_at < c.created_at AND lower(trim(a.status)) IN ${PAGA}) AS renovacao
  FROM cobrancas c
  LEFT JOIN subscriptions s ON s.id::text = c.assinatura_id::text
  LEFT JOIN clientes_master cm ON cm.id::text = c.user_id::text
  LEFT JOIN clientes_master cs ON cs.id::text = s.user_id::text
  WHERE coalesce(c.pagar_me_order_id, '') NOT LIKE 'or_fake%' AND coalesce(c.plano_id::text, '') NOT IN ${PLANOS_TESTE}
)`;

/** Uma linha por conta, com a assinatura que vale agora e a situação em uma palavra. */
const CONTAS = `contas AS (
  SELECT u.id::text AS id, u.nome, u.email, u.telefone, ${local('u.created_at')} AS criado, a.plano, a.plano_id, a.valor, a.ciclo, a.vencimento,
    pg.total, pg.ultimo,
    CASE WHEN a.status = 'ACTIVE' AND pg.ultimo IS NULL THEN 'sem_pagamento'
      WHEN a.status = 'ACTIVE' AND a.vencimento < ${HOJE} THEN 'atrasado'
      WHEN a.status = 'ACTIVE' THEN 'em_dia'
      WHEN a.status = 'PENDING' THEN 'recusado'
      WHEN a.status IS NOT NULL THEN 'encerrado'
      WHEN EXISTS (SELECT 1 FROM usuarios uc JOIN subscriptions s ON s.user_id::text = uc.cliente_master_id::text
        WHERE uc.user_id::text = u.id::text AND uc.ativo AND s.status = 'ACTIVE' AND s.plano_id IS NOT NULL) THEN 'equipe'
      ELSE 'gratis' END AS situacao
  FROM users u
  LEFT JOIN LATERAL (
    SELECT coalesce(s.status, '') AS status, s.plano_id, p.nome AS plano, coalesce(r.valor, s.value)::float8 AS valor,
      greatest(coalesce(p.ciclo, 1), 1) AS ciclo, coalesce(r.next_due_date, s.next_due_date) AS vencimento
    FROM subscriptions s
    LEFT JOIN planos p ON p.id = s.plano_id
    LEFT JOIN LATERAL (SELECT valor, next_due_date FROM recorrencias WHERE assinatura_id::text = s.id::text ORDER BY created_at DESC LIMIT 1) r ON TRUE
    WHERE (s.user_id::text = u.id::text OR s.user_id::text IN (SELECT id::text FROM clientes_master WHERE user_id::text = u.id::text))
      AND coalesce(s.plano_id::text, '') NOT IN ${PLANOS_TESTE} AND coalesce(s.pagar_me_customer_id, '') NOT LIKE 'cus_fake%'
    ORDER BY s.status = 'ACTIVE' DESC NULLS LAST, s.created_at DESC LIMIT 1
  ) a ON TRUE
  LEFT JOIN LATERAL (
    SELECT sum(valor) AS total, max(pago_em) AS ultimo FROM pagamentos WHERE dono = u.id::text AND situacao = 'paga'
  ) pg ON TRUE
)`;

const BASE = `WITH ${PAGAMENTOS}, ${CONTAS}`;
const PAGANTE = `situacao IN ('em_dia', 'atrasado')`;
const SITUACOES = ['em_dia', 'atrasado', 'sem_pagamento', 'recusado', 'encerrado', 'equipe', 'gratis'];

const texto = (v: unknown, max = 100) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

@Injectable()
export class PainelService {
  constructor(@InjectDataSource() private readonly banco: DataSource) {}

  private async um(sql: string, params: unknown[] = []) {
    return (await this.banco.query(sql, params))[0];
  }

  async resumo() {
    const [clientes, dinheiro, chat, visitantes, meses, planos, proximas] = await Promise.all([
      this.um(
        `${BASE} SELECT count(*)::int AS contas,
           count(*) FILTER (WHERE ${PAGANTE})::int AS pagantes,
           count(*) FILTER (WHERE situacao = 'atrasado')::int AS atrasados,
           count(*) FILTER (WHERE situacao = 'sem_pagamento')::int AS "semPagamento",
           count(*) FILTER (WHERE situacao = 'recusado')::int AS recusados,
           count(*) FILTER (WHERE situacao = 'encerrado')::int AS encerrados,
           count(*) FILTER (WHERE situacao = 'gratis')::int AS gratis,
           count(*) FILTER (WHERE ultimo IS NOT NULL)::int AS "jaPagaram",
           count(*) FILTER (WHERE criado::date = ${HOJE})::int AS "novasHoje",
           count(*) FILTER (WHERE criado::date > ${HOJE} - 7)::int AS novas7,
           count(*) FILTER (WHERE criado::date > ${HOJE} - 30)::int AS novas30,
           coalesce(sum(valor / ciclo) FILTER (WHERE ${PAGANTE}), 0)::float8 AS "receitaMensal",
           coalesce(sum(valor) FILTER (WHERE situacao IN ('em_dia', 'sem_pagamento') AND vencimento BETWEEN ${HOJE} AND ${HOJE} + 30), 0)::float8 AS previsto30
         FROM contas`,
      ),
      this.um(
        `WITH ${PAGAMENTOS} SELECT coalesce(sum(valor), 0)::float8 AS total,
           coalesce(sum(valor) FILTER (WHERE ${mes('pago_em')} = ${ESTE_MES}), 0)::float8 AS "esteMes"
         FROM pagamentos WHERE situacao = 'paga'`,
      ),
      this.um(
        `SELECT count(*)::int AS respostas, count(DISTINCT c.user_id)::int AS usaram30,
           count(DISTINCT c.user_id) FILTER (WHERE ${local('m.created_at')}::date > ${HOJE} - 7)::int AS usaram7
         FROM chat_messages m JOIN chat_conversations c ON c.id = m.conversation_id
         WHERE m.role = 'assistant' AND ${local('m.created_at')}::date > ${HOJE} - 30`,
      ),
      this.um(`SELECT coalesce(sum(total), 0)::int AS hoje FROM chat_contadores WHERE chave = 'visitantes:' || ${HOJE}::text`),
      this.banco.query(
        `WITH ${PAGAMENTOS} SELECT to_char(m, 'YYYY-MM') AS mes,
           (SELECT count(*)::int FROM users WHERE ${mes(local('created_at'))} = m) AS contas,
           (SELECT coalesce(sum(valor), 0)::float8 FROM pagamentos WHERE situacao = 'paga' AND ${mes('pago_em')} = m) AS recebido,
           (SELECT count(*)::int FROM pagamentos WHERE situacao = 'paga' AND NOT renovacao AND ${mes('pago_em')} = m) AS novas,
           (SELECT count(*)::int FROM pagamentos WHERE situacao = 'paga' AND renovacao AND ${mes('pago_em')} = m) AS renovacoes,
           (SELECT count(*)::int FROM pagamentos WHERE situacao = 'recusada' AND ${mes('criado')} = m) AS recusadas
         FROM generate_series(${ESTE_MES} - interval '5 months', ${ESTE_MES}, interval '1 month') m ORDER BY m DESC`,
      ),
      this.banco.query(
        `${BASE} SELECT coalesce(plano, 'Sem nome') AS nome, count(*)::int AS pagantes, sum(valor / ciclo)::float8 AS "receitaMensal"
         FROM contas WHERE ${PAGANTE} GROUP BY 1 ORDER BY 2 DESC, 1`,
      ),
      this.banco.query(
        `${BASE} SELECT nome, email, plano, valor, vencimento::text AS vencimento FROM contas
         WHERE situacao IN ('em_dia', 'atrasado', 'sem_pagamento') AND vencimento IS NOT NULL ORDER BY contas.vencimento, nome LIMIT 10`,
      ),
    ]);
    return { clientes, dinheiro, chat: { ...chat, visitantesHoje: visitantes.hoje }, meses, planos, proximas };
  }

  async contas(q: { busca?: string; situacao?: string }) {
    const situacao = q.situacao === 'pagantes' || SITUACOES.includes(q.situacao ?? '') ? q.situacao : '';
    const busca = texto(q.busca).toLowerCase();
    // Só procura no telefone quando a busca parece um telefone
    const telefone = /^[\d\s()+-]+$/.test(busca) ? busca.replace(/\D/g, '') : '';
    const linhas = await this.banco.query(
      `${BASE}, achadas AS (
         SELECT * FROM contas WHERE ($2 = '' OR situacao = $2 OR ($2 = 'pagantes' AND ${PAGANTE}))
           AND (strpos(lower(email), $1) > 0 OR strpos(lower(nome), $1) > 0
             OR ($3 <> '' AND strpos(regexp_replace(coalesce(telefone, ''), '\\D', '', 'g'), $3) > 0))
       )
       SELECT id, nome, email, telefone, to_char(criado, 'YYYY-MM-DD') AS "criadoEm", situacao, plano, valor, ciclo, vencimento::text AS vencimento,
         coalesce(total, 0)::float8 AS "totalPago", to_char(ultimo, 'YYYY-MM-DD') AS "ultimoPagamento",
         (SELECT to_char(max(${local('m.created_at')}), 'YYYY-MM-DD') FROM chat_messages m JOIN chat_conversations c ON c.id = m.conversation_id
           WHERE c.user_id::text = achadas.id) AS "ultimoUso",
         (SELECT count(*)::int FROM achadas) AS quantidade
       FROM achadas ORDER BY criado DESC LIMIT 200`,
      [busca, situacao, telefone],
    );
    return { quantidade: linhas[0]?.quantidade ?? 0, lista: linhas.map(({ quantidade, ...conta }) => conta) };
  }

  async pagamentos(q: { busca?: string; situacao?: string }) {
    const situacao = ['paga', 'recusada', 'processando', 'estornada'].includes(q.situacao ?? '') ? q.situacao : '';
    const params = [texto(q.busca).toLowerCase(), situacao];
    // Cartão recusado na primeira compra não chega a ligar a cobrança à conta: o nome vem dos dados do checkout
    const filtro = `WITH ${PAGAMENTOS}, lista AS (
        SELECT g.*, p.nome AS plano, coalesce(u.nome, substring(g.dados_assinatura from '"name":"([^"]*)"'), 'Sem conta') AS nome,
          coalesce(u.email, substring(g.dados_assinatura from '"email":"([^"]*)"'), '') AS email
        FROM pagamentos g LEFT JOIN users u ON u.id::text = g.dono LEFT JOIN planos p ON p.id::text = g.plano_id::text
      ), achados AS (
        SELECT * FROM lista WHERE ($2 = '' OR situacao = $2) AND (strpos(lower(email), $1) > 0 OR strpos(lower(nome), $1) > 0)
      )`;
    const [total, lista] = await Promise.all([
      this.um(`${filtro} SELECT count(*)::int AS quantidade, coalesce(sum(valor) FILTER (WHERE situacao = 'paga'), 0)::float8 AS recebido FROM achados`, params),
      this.banco.query(
        `${filtro} SELECT id, nome, email, plano, valor, situacao, renovacao, pedido, to_char(CASE WHEN situacao = 'paga' THEN pago_em ELSE criado END, 'YYYY-MM-DD') AS data
         FROM achados ORDER BY criado DESC LIMIT 200`,
        params,
      ),
    ]);
    return { ...total, lista };
  }

  /** Até 10 tentativas de entrada por internet a cada 15 minutos. */
  async podeTentarEntrar(codigoDoIp: string): Promise<boolean> {
    const linha = await this.um(
      `INSERT INTO chat_contadores AS c (chave, total, expira_em) VALUES ($1, 1, now() + interval '15 minutes')
       ON CONFLICT (chave) DO UPDATE SET total = CASE WHEN c.expira_em < now() THEN 1 ELSE c.total + 1 END,
         expira_em = CASE WHEN c.expira_em < now() THEN excluded.expira_em ELSE c.expira_em END
       RETURNING total`,
      [`admin:${codigoDoIp}`],
    );
    return linha.total <= 10;
  }
}
