import { ArrayMaxSize, IsArray, IsString, IsNotEmpty, IsEnum, IsOptional, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';
import { CategoriaAnotacao } from '../entities/anotacao.entity';

export class CreateAnotacaoDto {
  // Título e conteúdo podem vir vazios quando há foto: o service confere
  @IsString()
  @MaxLength(255, { message: 'Título deve ter no máximo 255 caracteres' })
  titulo: string;

  @IsString()
  conteudo: string;

  @IsString()
  conteudoHTML: string;

  @IsEnum(CategoriaAnotacao, {
    message: 'Categoria deve ser uma das opções válidas: Lembrete, Estudo, Paciente, Material, Curso, Protocolo, Outro',
  })
  @IsNotEmpty({ message: 'Categoria é obrigatória' })
  categoria: CategoriaAnotacao;

  @IsString()
  @IsNotEmpty({ message: 'Cor é obrigatória' })
  @Matches(/^#[0-9A-Fa-f]{6}$/, { message: 'Cor deve estar no formato hexadecimal (#RRGGBB)' })
  cor: string;

  @ValidateIf((o) => o.pastaId !== null && o.pastaId !== undefined)
  @IsUUID(undefined, { message: 'Pasta inválida' })
  pastaId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12, { message: 'Cada anotação pode ter até 12 fotos' })
  @IsUUID(undefined, { each: true, message: 'Foto inválida' })
  fotos?: string[];
}
