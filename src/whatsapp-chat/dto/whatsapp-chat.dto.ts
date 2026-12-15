import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class CodigoVinculoDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  codigo: string;
}

export class SimularMensagemDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  telefone: string;

  @IsOptional()
  @IsString()
  @MaxLength(4096)
  texto?: string;

  /** data URI, para testar foto e áudio sem a Meta */
  @IsOptional()
  @IsString()
  midia?: string;

  @IsOptional()
  @IsIn(['imagem', 'audio'])
  tipoMidia?: 'imagem' | 'audio';
}
