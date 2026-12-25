import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Assinatura } from '../assinaturas/entities/assinatura.entity';
import { StorageModule } from '../storage/storage.module';
import { ClienteMaster } from '../users/entities/cliente-master.entity';
import { UserComum } from '../users/entities/user-comum.entity';
import { GaleriaAlbum } from './entities/galeria-album.entity';
import { GaleriaItem } from './entities/galeria-item.entity';
import { GaleriaController } from './galeria.controller';
import { GaleriaService } from './galeria.service';

@Module({
  imports: [TypeOrmModule.forFeature([GaleriaItem, GaleriaAlbum, Assinatura, ClienteMaster, UserComum]), StorageModule],
  controllers: [GaleriaController],
  providers: [GaleriaService],
  exports: [GaleriaService],
})
export class GaleriaModule {}
