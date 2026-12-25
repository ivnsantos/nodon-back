import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { UserBase } from '../../users/entities/user-base.entity';
import { GaleriaAlbum } from './galeria-album.entity';

/** Foto ou arquivo guardado pela pessoa. O conteúdo fica no R2, em partes; aqui ficam o nome, o tamanho e a miniatura. */
@Entity('galeria_itens')
@Index(['userId', 'createdAt'])
export class GaleriaItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => UserBase, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: UserBase;

  @Column({ name: 'album_id', type: 'uuid', nullable: true })
  albumId: string | null;

  // Apagar o álbum não apaga o que está nele
  @ManyToOne(() => GaleriaAlbum, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'album_id' })
  album: GaleriaAlbum | null;

  @Column({ type: 'varchar', length: 10 })
  tipo: 'foto' | 'arquivo';

  @Column({ type: 'varchar', length: 120 })
  nome: string;

  @Column({ type: 'varchar', length: 100 })
  mime: string;

  @Column({ type: 'int' })
  tamanho: number;

  @Column({ type: 'int' })
  partes: number;

  @Column({ type: 'int', default: 0 })
  recebidas: number;

  // false: o envio começou e ainda não terminou
  @Column({ type: 'boolean', default: false })
  pronto: boolean;

  @Column({ type: 'text', nullable: true, select: false })
  miniatura: string | null;

  // Caminho sorteado e nunca enviado ao navegador: o endereço público do R2 serviria o arquivo a quem o soubesse
  @Column({ type: 'varchar', length: 120, select: false })
  caminho: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
