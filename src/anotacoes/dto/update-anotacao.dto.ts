import { ArrayMaxSize, IsArray, IsString, IsOptional, IsEnum, IsBoolean, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';
import { CategoriaAnotacao } from '../entities/anotacao.entity';

export class UpdateAnotacaoDto {
  @IsString()
  @IsOptional()
  @MaxLength(255, { message: 'Título deve ter no máximo 255 caracteres' })
  titulo?: string;

  @IsString()
  @IsOptional()
  conteudo?: string;

  @IsString()
  @IsOptional()
  conteudoHTML?: string;

  @IsEnum(CategoriaAnotacao, {
    message: 'Categoria deve ser uma das opções válidas: Lembrete, Estudo, Paciente, Material, Curso, Protocolo, Outro',
  })
  @IsOptional()
  categoria?: CategoriaAnotacao;

  @IsString()
  @IsOptional()
  @Matches(/^#[0-9A-Fa-f]{6}$/, { message: 'Cor deve estar no formato hexadecimal (#RRGGBB)' })
  cor?: string;

  @IsBoolean()
  @IsOptional()
  ativo?: boolean;

  @ValidateIf((o) => o.pastaId !== null && o.pastaId !== undefined)
  @IsUUID(undefined, { message: 'Pasta inválida' })
  pastaId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12, { message: 'Cada anotação pode ter até 12 fotos' })
  @IsUUID(undefined, { each: true, message: 'Foto inválida' })
  fotos?: string[];
}
