# Backend NestJS - NODON

Backend desenvolvido com NestJS, TypeORM e PostgreSQL para a plataforma NODON.

## Estrutura

- **Autenticação**: JWT com controle de acesso por tipo de usuário
- **Cliente Master**: Pode criar e gerenciar outros usuários
- **Planos**: Sistema de planos de assinatura
- **Cupons**: Sistema de cupons de desconto
- **Assinaturas**: Integração com Asaas para pagamentos

## Configuração

1. Instalar dependências:
```bash
npm install
```

2. Configurar variáveis de ambiente no arquivo `.env`:
```env
DB_SSL=false
DB_HOST=localhost
DB_PORT=5432
DB_USERNAME=postgres
DB_PASSWORD=root
DB_NAME=nodondb
WALLETID_ASAAS=f8b6dd74-3874-4374-9b73-a6ea9528675f
ASAAS_API_KEY=sua_chave_api_asaas
JWT_SECRET=NodonDentista@8898GOLdoPalmeiras
PORT=5000
```

3. Criar banco de dados PostgreSQL:
```sql
CREATE DATABASE nodondb;
```

4. Executar o servidor:
```bash
npm run dev:server
```

## Endpoints Principais

### Autenticação
- `POST /api/auth/login` - Login
- `POST /api/auth/register-master` - Registrar Cliente Master
- `POST /api/auth/register-user` - Registrar Usuário (requer autenticação master)

### Usuários
- `GET /api/users` - Listar usuários (master only)
- `GET /api/users/:id` - Buscar usuário
- `PUT /api/users/:id` - Atualizar usuário (master only)
- `DELETE /api/users/:id` - Deletar usuário (master only)

### Planos
- `GET /api/planos` - Listar planos
- `GET /api/planos/:id` - Buscar plano
- `POST /api/planos` - Criar plano (autenticado)
- `POST /api/planos/seed` - Popular planos padrão

### Cupons
- `GET /api/cupons` - Listar cupons
- `GET /api/cupons/:id` - Buscar cupom
- `GET /api/cupons/name/:name` - Buscar cupom por nome
- `POST /api/cupons` - Criar cupom (autenticado)

### Assinaturas
- `POST /api/assinaturas` - Criar assinatura (autenticado)
- `GET /api/assinaturas` - Listar assinaturas
- `GET /api/assinaturas/minha` - Minha assinatura
- `GET /api/assinaturas/:id` - Buscar assinatura
- `DELETE /api/assinaturas/:id` - Cancelar assinatura

## Integração Asaas

O sistema está configurado para usar a API do Asaas (sandbox). Para produção, altere a URL em `assinaturas.service.ts`:

```typescript
private asaasApiUrl = 'https://api.asaas.com/api/v3'; // Produção
```

## Estrutura de Dados

### Cliente Master
- Pode criar múltiplos usuários
- Possui assinaturas vinculadas
- Controla acesso de seus usuários

### Usuários
- Vinculados a um Cliente Master
- Podem ser do tipo: master, admin, usuario

### Planos
- Valor original e promocional
- Limite de análises por mês
- Ativo/Inativo

### Cupons
- Nome e campanha
- Valor de desconto
- Ativo/Inativo

### Assinaturas
- Vinculada a Cliente Master
- Vinculada a Plano
- Opcionalmente vinculada a Cupom
- Integração completa com Asaas
- Armazena dados do cartão de crédito (tokenizado)


## Chat da NODON no WhatsApp (Meta Cloud API)

**Regra: o chat do site e o WhatsApp são a mesma NODON.** Usam a mesma IA (`ChatService`), o mesmo histórico e as mesmas interações grátis. Mudou o fluxo do chat no site, mude em `src/whatsapp-chat/`.

1. Na Meta, aponte o webhook para `https://nodon-back.vercel.app/api/whatsapp/webhook` e assine o campo `messages`.
2. Configure as variáveis abaixo na Vercel e publique de novo.

| Variável | O que é |
| --- | --- |
| `WHATSAPP_MODO` | `meta` liga o canal. Sem ela, nada é enviado nem recebido |
| `WHATSAPP_TOKEN` | Token permanente do usuário do sistema (`whatsapp_business_messaging`) |
| `WHATSAPP_NUMERO_ID` | Phone Number ID |
| `WHATSAPP_NUMERO` | Número público com DDI, para os links do site (ex.: 5511999999999) |
| `WHATSAPP_SEGREDO_APP` | App Secret: confere a assinatura de cada webhook |
| `WHATSAPP_TOKEN_VERIFICACAO` | Texto inventado por você, igual ao cadastrado no webhook |
| `WHATSAPP_API_VERSAO` | Opcional. Padrão `v24.0` |
| `WHATSAPP_SITE_URL` | Opcional. Padrão `https://www.nodon.com.br` |

Fora de produção e com o canal em sandbox, `POST /api/whatsapp/simular` (`{ "telefone", "texto" }`) conversa sem a Meta.
Comandos: `NOVO` começa outra conversa, `PLANOS` mostra os planos, `SAIR` para as mensagens e `VOLTAR` retoma.
Os avisos por template (anamnese, agenda, códigos) continuam em `src/whatsapp/`, pela `WHATSAPP_API_URL`.

## Galeria, pastas das anotações e conversa por voz

- **Galeria** (`src/galeria/`): fotos e arquivos de cada pessoa, até 25 MB cada. Espaço: 20 MB na conta grátis e 200 MB com plano. O arquivo vai e volta em partes de 3 MB (a Vercel recusa pedidos acima de 4,5 MB) e só sai pela API, com login. O caminho no R2 nunca é enviado ao navegador, porque o bucket tem endereço público.
- **Anotações**: as pastas são da clínica e as fotos ficam na galeria de quem escreveu. Quem é da clínica vê a foto enquanto ela estiver numa anotação ativa.
- **Voz** (`src/chat/voz.ts`): com `voz: true` em `POST /api/chat/stream`, a resposta também vem falada (eventos `som` e `som-fim`). Usa a `OPENAI_API_KEY`. Cada token de voz desconta 50 do limite do plano.

| Variável | O que é |
| --- | --- |
| `OPENAI_VOZ` | Opcional. Padrão `marin` (feminina) |
| `OPENAI_MODELO_VOZ` | Opcional. Padrão `gpt-realtime-2.1-mini` |
