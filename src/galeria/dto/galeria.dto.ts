import { ArrayMaxSize, IsArray, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf } from 'class-validator';

export class CriarItemDto {
  @IsString()
  @IsNotEmpty({ message: 'Arquivo sem nome' })
  @MaxLength(120, { message: 'O nome do arquivo deve ter no máximo 120 caracteres' })
  nome: string;

  @IsInt()
  @Min(1, { message: 'Arquivo vazio' })
  tamanho: number;

  @IsOptional()
  @IsString()
  @MaxLength(60_000)
  @Matches(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/, { message: 'Miniatura inválida' })
  miniatura?: string;

  @IsOptional()
  @IsUUID(undefined, { message: 'Álbum inválido' })
  albumId?: string | null;
}

export class MoverItemDto {
  @ValidateIf((o) => o.albumId !== null)
  @IsUUID(undefined, { message: 'Álbum inválido' })
  albumId: string | null;
}

export class AlbumDto {
  @IsString()
  @Matches(/\S/, { message: 'Dê um nome ao álbum' })
  @MaxLength(60, { message: 'O nome do álbum deve ter no máximo 60 caracteres' })
  nome: string;
}

export class MiniaturasDto {
  @IsArray()
  @ArrayMaxSize(40)
  @IsUUID(undefined, { each: true })
  ids: string[];
}
