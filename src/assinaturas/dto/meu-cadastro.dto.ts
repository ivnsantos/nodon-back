import { OmitType } from '@nestjs/swagger';
import { CreateCustomerDto } from './create-customer.dto';

/** Dados de cobrança de quem já está logado. Nome, e-mail e senha são os da própria conta. */
export class MeuCadastroDto extends OmitType(CreateCustomerDto, ['name', 'email', 'password'] as const) {}
