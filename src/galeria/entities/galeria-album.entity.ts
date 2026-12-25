import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { UserBase } from '../../users/entities/user-base.entity';

@Entity('galeria_albuns')
export class GaleriaAlbum {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => UserBase, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: UserBase;

  @Column({ type: 'varchar', length: 60 })
  nome: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
