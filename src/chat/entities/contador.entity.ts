import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Contagem do uso grátis: visitantes (código do navegador e do IP) e contas sem plano (por dia). */
@Entity('chat_contadores')
export class ChatContador {
  @PrimaryColumn({ type: 'varchar', length: 120 })
  chave: string;

  @Column({ type: 'int', default: 0 })
  total: number;

  @Column({ name: 'expira_em', type: 'timestamptz' })
  expiraEm: Date;
}
