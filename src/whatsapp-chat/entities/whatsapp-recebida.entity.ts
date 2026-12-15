import { Entity, PrimaryColumn, CreateDateColumn } from 'typeorm';

/** IDs já processados: a Meta reenvia o mesmo webhook e a pessoa não pode receber duas respostas. */
@Entity('whatsapp_recebidas')
export class WhatsAppRecebida {
  @PrimaryColumn({ type: 'varchar', length: 255 })
  id: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
