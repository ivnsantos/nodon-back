import { Entity, Column, PrimaryColumn, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

/** Quem conversa com a NODON pelo WhatsApp. Um telefone liga a no máximo uma conta. */
@Entity('whatsapp_contatos')
export class WhatsAppContato {
  /** Só dígitos, com DDI (ex.: 5511999999999) */
  @PrimaryColumn({ type: 'varchar', length: 20 })
  telefone: string;

  @Index()
  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  /** Conversa em andamento: a mesma que aparece na barra lateral do site */
  @Column({ name: 'conversation_id', type: 'uuid', nullable: true })
  conversationId: string | null;

  @Column({ name: 'perguntas_visitante', type: 'int', default: 0 })
  perguntasVisitante: number;

  /** Últimas mensagens de quem ainda não tem conta, para a conversa ter sequência */
  @Column({ name: 'conversa_visitante', type: 'jsonb', nullable: true })
  conversaVisitante: { role: 'user' | 'assistant'; content: string }[] | null;

  @Column({ type: 'boolean', default: false })
  saiu: boolean;

  @Column({ name: 'ultima_mensagem_em', type: 'timestamptz', nullable: true })
  ultimaMensagemEm: Date | null;

  /** Trava para responder uma mensagem por vez quando a pessoa manda várias seguidas */
  @Column({ name: 'ocupado_ate', type: 'timestamptz', nullable: true })
  ocupadoAte: Date | null;

  /** Código do link que conecta este telefone a uma conta */
  @Index({ unique: true })
  @Column({ name: 'link_codigo', type: 'varchar', length: 64, nullable: true })
  linkCodigo: string | null;

  @Column({ name: 'link_expira_em', type: 'timestamptz', nullable: true })
  linkExpiraEm: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
