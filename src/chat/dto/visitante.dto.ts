import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

/** Rota pública: só texto e arquivos mandados na hora, nunca um endereço para o servidor baixar. */
export class VisitanteDto {
  @IsUUID()
  visitante: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000, { message: 'Mensagem muito longa. Tente resumir.' })
  message?: string;

  @IsOptional()
  @Matches(/^data:audio\/(webm|mp4|ogg);base64,/, { message: 'Áudio inválido' })
  @MaxLength(2_500_000, { message: 'Áudio muito longo. Fale por até 1 minuto e meio.' })
  audio?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1, { message: 'Envie uma imagem por vez.' })
  @Matches(/^data:image\/(jpeg|png|webp);base64,/, { each: true, message: 'Imagem inválida' })
  @MaxLength(2_000_000, { each: true, message: 'Imagem muito grande.' })
  images?: string[];

  @IsOptional()
  @IsBoolean()
  voz?: boolean;

  @IsOptional()
  @IsArray()
  history?: { role: 'user' | 'assistant'; content: string }[];
}

export class ImportarConversaDto {
  @IsArray()
  mensagens: { role: 'user' | 'assistant'; content: string }[];
}
