import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PlanosService } from './planos.service';
import { PlanosController } from './planos.controller';
import { AjusteAnoNovoService } from './ajuste-ano-novo.service';
import { Plano } from './entities/plano.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Plano])],
  controllers: [PlanosController],
  providers: [PlanosService, AjusteAnoNovoService],
  exports: [PlanosService],
})
export class PlanosModule {
  constructor(private planosService: PlanosService) {}
}

