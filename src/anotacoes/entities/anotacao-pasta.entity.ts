import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { ClienteMaster } from '../../users/entities/cliente-master.entity';
import { UserBase } from '../../users/entities/user-base.entity';

/** Pasta de anotações. Como as anotações, é da clínica; só quem criou muda ou apaga. */
@Entity('anotacoes_pastas')
export class AnotacaoPasta {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'cliente_master_id', type: 'uuid' })
  clienteMasterId: string;

  @ManyToOne(() => ClienteMaster, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'cliente_master_id' })
  clienteMaster: ClienteMaster;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => UserBase, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: UserBase;

  @Column({ type: 'varchar', length: 80 })
  nome: string;

  @Column({ type: 'varchar', length: 7, default: '#90CAF9' })
  cor: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
