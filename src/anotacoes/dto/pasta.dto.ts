import { IsString, Matches, MaxLength } from 'class-validator';

export class PastaDto {
  @IsString()
  @Matches(/\S/, { message: 'Dê um título à pasta' })
  @MaxLength(80, { message: 'O título da pasta deve ter no máximo 80 caracteres' })
  nome: string;

  @IsString()
  @Matches(/^#[0-9A-Fa-f]{6}$/, { message: 'Cor deve estar no formato hexadecimal (#RRGGBB)' })
  cor: string;
}
