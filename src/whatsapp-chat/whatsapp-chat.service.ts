import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { Readable } from 'stream';
import { GaleriaService } from '../galeria/galeria.service';
import { ChatService } from '../chat/chat.service';
import { ChatMessageEntity } from '../chat/entities/chat-message.entity';
import { Assinatura } from '../assinaturas/entities/assinatura.entity';
import { ClienteMaster } from '../users/entities/cliente-master.entity';
import { UserBase } from '../users/entities/user-base.entity';
import { UserComum } from '../users/entities/user-comum.entity';
import { WhatsAppContato } from './entities/whatsapp-contato.entity';
import { WhatsAppRecebida } from './entities/whatsapp-recebida.entity';
import { Envio, MetaApiService } from './meta-api.service';
import { dividirTexto, MensagemRecebida, normalizarTelefone, paraWhatsApp, simplificar } from './whatsapp-texto';

// Regra do projeto: o chat do site e o WhatsApp são a mesma NODON. Os números e os textos abaixo
// espelham o chat da home (frontend: GuestHomeChat/guestHomeChatConfig.js). Mudou lá, mude aqui.
const LIMITE_VISITANTE = 2;
const LIMITE_GRATIS = 5;

const HORA = 60 * 60 * 1000;
const JANELA_CONVERSA = 24 * HORA;
const VALIDADE_LINK = 24 * HORA;
const TRAVA = 2 * 60 * 1000;

const ABERTURA = 'Olá! Você será um futuro médico, enfermeiro ou dentista?';
const AREAS = ['Medicina', 'Enfermagem', 'Odontologia'];
const AVISO =
  '_A NODON é uma ferramenta de apoio educacional e informativo. Não substitui consulta, diagnóstico, prescrição ou orientação de um profissional de saúde habilitado._';

const AREA_DA_SAUDE = /(medic|enferm|dentist|odont|farmac|fisio|nutri|fono|psico|biomed|veterin|estudante|residencia)/;
const CUMPRIMENTO = /^(oi+e?|ola|opa|eai|e ai|bom dia|boa tarde|boa noite|hello|hey|salve)[\s!.,?]*$/;
const SAIR = /^(sair|parar|pare|stop)[\s!.]*$/;
const VOLTAR = /^(voltar|start|comecar)[\s!.]*$/;
const NOVO_CHAT = /^(novo|novo chat|nova conversa)[\s!.]*$/;
const CONECTAR = /^(quero )?conectar( a)?( minha)? conta( nodon)?[\s!.]*$/;
const PLANOS = /^(ver )?(os )?planos?[\s!.?]*$/;

export type Midia = { tipo: 'imagem' | 'audio'; baixar: () => Promise<string> };

const primeiroNome = (nome?: string | null) => (nome ?? '').trim().split(/\s+/)[0] || '';
const plural = (n: number) => `${n} ${n === 1 ? 'interação grátis' : 'interações grátis'}`;

@Injectable()
export class WhatsAppChatService {
  constructor(
    private readonly meta: MetaApiService,
    private readonly chatService: ChatService,
    private readonly galeria: GaleriaService,
    @InjectRepository(WhatsAppContato) private readonly contatos: Repository<WhatsAppContato>,
    @InjectRepository(WhatsAppRecebida) private readonly recebidas: Repository<WhatsAppRecebida>,
    @InjectRepository(ChatMessageEntity) private readonly mensagens: Repository<ChatMessageEntity>,
    @InjectRepository(Assinatura) private readonly assinaturas: Repository<Assinatura>,
    @InjectRepository(UserBase) private readonly usuarios: Repository<UserBase>,
    @InjectRepository(ClienteMaster) private readonly masters: Repository<ClienteMaster>,
    @InjectRepository(UserComum) private readonly comuns: Repository<UserComum>,
  ) {}

  // ---------- Entrada ----------

  /** Uma mensagem que chegou no webhook: responde pela Meta. Nunca lança erro. */
  async processar(recebida: MensagemRecebida): Promise<void> {
    const telefone = normalizarTelefone(recebida.de);
    try {
      const nova = await this.recebidas.createQueryBuilder().insert().values({ id: recebida.id }).orIgnore().returning('id').execute();
      if (!nova.raw?.length) return; // reenvio da Meta

      await this.emFila(telefone, async (contato) => {
        if (contato.saiu && !VOLTAR.test(simplificar(recebida.texto))) return;
        await this.meta.mostrarDigitando(recebida.id);
        const { midia } = recebida;
        const envios = recebida.naoSuportada
          ? [{ texto: 'Por aqui eu entendo texto, áudio e foto. Pode mandar de um desses jeitos?' }]
          : await this.responder(contato, recebida.texto, midia && { tipo: midia.tipo, baixar: () => this.meta.baixarMidia(midia.id) });
        for (const envio of envios) await this.meta.enviar(telefone, envio);
      });
    } catch (erro: any) {
      console.error(`[whatsapp] falha ao responder: ${erro?.message}`);
      await this.meta
        .enviar(telefone, { texto: 'Não consegui responder agora. Tente de novo em instantes.' })
        .catch((e) => console.error(`[whatsapp] aviso de falha: ${e.message}`));
    }
    // Faxina: a Meta só reenvia por alguns dias
    if (Math.random() < 0.01) {
      await this.recebidas.delete({ createdAt: LessThan(new Date(Date.now() - 14 * 24 * HORA)) }).catch(() => undefined);
    }
  }

  /** Mesmo caminho do WhatsApp real, sem a Meta (só fora de produção). */
  async simular(telefoneBruto: string, texto: string, midia?: Midia): Promise<Envio[]> {
    return this.emFila(normalizarTelefone(telefoneBruto), (contato) => this.responder(contato, texto, midia));
  }

  // Quem manda várias mensagens seguidas é respondido uma de cada vez.
  private async emFila<T>(telefone: string, tarefa: (contato: WhatsAppContato) => Promise<T>): Promise<T> {
    await this.contatos.createQueryBuilder().insert().values({ telefone }).orIgnore().execute();
    const desistir = Date.now() + 60_000;
    for (;;) {
      const trava = await this.contatos
        .createQueryBuilder()
        .update()
        .set({ ocupadoAte: new Date(Date.now() + TRAVA) })
        .where('telefone = :telefone AND (ocupado_ate IS NULL OR ocupado_ate < NOW())', { telefone })
        .execute();
      if (trava.affected) break;
      if (Date.now() > desistir) throw new Error('fila cheia');
      await new Promise((r) => setTimeout(r, 600));
    }
    try {
      return await tarefa(await this.contatos.findOneByOrFail({ telefone }));
    } finally {
      await this.contatos.update({ telefone }, { ocupadoAte: null });
    }
  }

  // ---------- Conversa ----------

  private async responder(contato: WhatsAppContato, texto: string, midia?: Midia): Promise<Envio[]> {
    const { telefone } = contato;
    const comando = simplificar(texto);

    if (SAIR.test(comando)) {
      await this.contatos.update({ telefone }, { saiu: true });
      return [{ texto: 'Pronto, não te mando mais mensagens. Se quiser voltar, é só escrever *VOLTAR*.' }];
    }
    const voltou = VOLTAR.test(comando);
    if (contato.saiu && !voltou) return [];

    const agora = new Date();
    const parada = !contato.ultimaMensagemEm || agora.getTime() - contato.ultimaMensagemEm.getTime() > JANELA_CONVERSA;
    const pediuAbertura = voltou || NOVO_CHAT.test(comando);
    const comecar = parada || pediuAbertura;
    const soAbertura = !midia && (pediuAbertura || CUMPRIMENTO.test(comando));
    if (comecar) contato.conversationId = null;
    await this.contatos.update({ telefone }, { saiu: false, ultimaMensagemEm: agora, conversationId: contato.conversationId });

    const user = contato.userId ? await this.usuarios.findOneBy({ id: contato.userId }) : null;
    const entrada = { texto: texto.trim(), comando, comecar, soAbertura, midia };
    return user ? this.responderConta(contato, user, entrada) : this.responderVisitante(contato, entrada);
  }

  // Mesmo funil da home: 2 perguntas, depois a conta grátis.
  private async responderVisitante(
    contato: WhatsAppContato,
    { texto, comando, comecar, soAbertura, midia }: { texto: string; comando: string; comecar: boolean; soAbertura: boolean; midia?: Midia },
  ): Promise<Envio[]> {
    if (CONECTAR.test(comando)) {
      return [await this.convite(contato, 'Vamos conectar sua conta da NODON a este WhatsApp. Toque no botão e confirme.', 'Conectar conta')];
    }
    if (contato.perguntasVisitante >= LIMITE_VISITANTE) {
      return [
        await this.convite(
          contato,
          `Para continuar de graça, crie sua conta ou entre na que você já tem. A conta nova ganha ${LIMITE_GRATIS} interações, sem cartão.`,
        ),
      ];
    }

    const boasVindas: Envio = {
      texto: `*Estude, revise e tire suas dúvidas com a NODON.*\n\nPergunte por texto, voz ou imagem. Comece agora, é grátis.\n\n${AVISO}`,
    };
    if (soAbertura) {
      const abertura: Envio = { texto: ABERTURA, botoes: AREAS };
      return comecar ? [boasVindas, abertura] : [abertura];
    }

    const numero = contato.perguntasVisitante + 1;
    await this.contatos.update({ telefone: contato.telefone }, { perguntasVisitante: numero });
    const antes = comecar ? [boasVindas] : [];

    if (numero < LIMITE_VISITANTE) {
      const inicio = AREA_DA_SAUDE.test(comando)
        ? 'Perfeito. Dá para perceber que você vive a área da saúde de perto.'
        : 'Entendi. A NODON acompanha estudantes e profissionais de toda a saúde.';
      return [...antes, { texto: `${inicio} Pode perguntar à vontade, aqui a conversa é grátis. Qual dúvida você quer tirar agora?` }];
    }

    const assunto = texto || (midia?.tipo === 'audio' ? 'áudio enviado' : 'imagem enviada');
    const curto = assunto.length > 140 ? `${assunto.slice(0, 140)}…` : assunto;
    return [
      ...antes,
      await this.convite(
        contato,
        `Boa pergunta. Sobre “${curto}”, o caminho mais seguro é organizar o raciocínio: contexto, sinais principais, hipóteses e o que ainda falta confirmar. Posso aprofundar isso com você.\n\nPara continuar de graça, crie sua conta gratuita. O plano inicial libera mais ${LIMITE_GRATIS} interações no chat, sem cartão.`,
      ),
    ];
  }

  // Conta conectada: IA de verdade, com as interações grátis ou o plano da pessoa.
  private async responderConta(
    contato: WhatsAppContato,
    user: UserBase,
    { texto, comando, comecar, soAbertura, midia }: { texto: string; comando: string; comecar: boolean; soAbertura: boolean; midia?: Midia },
  ): Promise<Envio[]> {
    const nome = primeiroNome(user.nome);
    const assinatura = await this.assinaturaAtiva(user.id);
    const usados = assinatura ? 0 : await this.usosGratis(user.id);

    if (CONECTAR.test(comando)) return [{ texto: 'Sua conta já está conectada a este WhatsApp. Pode perguntar à vontade.' }];
    if (PLANOS.test(comando) && !assinatura) return [this.planos('Estes são os planos da NODON:')];
    if (!assinatura && usados >= LIMITE_GRATIS) {
      return [
        this.planos(
          `Que bom te ver de volta${nome ? `, ${nome}` : ''}! Suas interações grátis acabaram. Escolha um plano para continuar, sem pressa.`,
        ),
      ];
    }
    if (soAbertura && comecar) {
      const saldo = assinatura ? '' : `\n\nVocê ainda tem ${plural(LIMITE_GRATIS - usados)}.`;
      return [{ texto: `*Olá${nome ? `, ${nome}` : ''}! Como posso ajudar hoje?*\n\nPergunte por texto, voz ou imagem.${saldo}` }];
    }
    if (!texto && !midia) return [{ texto: 'Não consegui ler essa mensagem. Pode escrever de novo?' }];
    if (assinatura && (await this.passouDoLimite(user.id, assinatura))) {
      return [{ texto: 'Limite de tokens do período da assinatura atingido. Aguarde a próxima renovação ou faça upgrade do plano.' }];
    }

    const { resposta, transcricao } = await this.perguntarIA(contato, user.id, texto, midia);
    const envios: Envio[] = [];
    if (transcricao) envios.push({ texto: `_Ouvi: “${transcricao.slice(0, 500)}${transcricao.length > 500 ? '…' : ''}”_` });
    envios.push(...dividirTexto(paraWhatsApp(resposta)).map((parte) => ({ texto: parte })));

    if (!assinatura && usados + 1 >= LIMITE_GRATIS) {
      envios.push(
        this.planos(
          `Foi ótimo conversar com você! Essas foram suas ${LIMITE_GRATIS} conversas grátis. Quando quiser seguir, é só escolher um plano, sem pressa.`,
        ),
      );
    }
    return envios;
  }

  // Mesma IA e mesmo histórico do site: a conversa aparece na barra lateral da plataforma.
  private async perguntarIA(contato: WhatsAppContato, userId: string, texto: string, midia?: Midia) {
    const anexo = midia ? await midia.baixar() : undefined;
    const historico = contato.conversationId ? await this.chatService.getHistory(contato.conversationId) : [];
    const resultado: any = await this.chatService.sendMessageStream({
      message: texto || undefined,
      images: anexo && midia?.tipo === 'imagem' ? [anexo] : undefined,
      audio: anexo && midia?.tipo === 'audio' ? anexo : undefined,
      history: historico.slice(-10),
      clienteMasterId: userId,
    });

    const { resposta, tokens } =
      'response' in resultado ? { resposta: resultado.response, tokens: resultado.tokensUsed } : await this.lerStream(resultado);
    if (!resposta) throw new Error('IA sem resposta');
    const transcricao: string | undefined = resultado.transcription;

    let conversationId = contato.conversationId;
    if (!conversationId) {
      // Sem clienteMasterId: a conversa fica só com a própria pessoa, não com toda a clínica
      conversationId = (await this.chatService.createConversation(userId)).id;
      await this.contatos.update({ telefone: contato.telefone }, { conversationId });
    }
    await this.chatService.saveMessage(conversationId, 'user', transcricao || texto || '[Imagem enviada]', undefined, resultado.imageUrls);
    await this.chatService.saveMessage(conversationId, 'assistant', resposta, tokens);
    if (anexo && midia?.tipo === 'imagem') await this.guardarNaGaleria(userId, anexo);
    return { resposta, transcricao };
  }

  // Como no site: a foto mandada no chat fica na galeria da pessoa. Galeria cheia não atrapalha a resposta.
  private async guardarNaGaleria(userId: string, anexo: string) {
    const [, base64] = /^data:image\/jpeg;base64,(.+)$/s.exec(anexo) ?? [];
    if (!base64) return;
    const quando = new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).replace(',', '');
    await this.galeria
      .guardarFoto(userId, Buffer.from(base64, 'base64'), `WhatsApp ${quando}.jpg`)
      .catch((e) => console.error(`[whatsapp] galeria: ${e.message}`));
  }

  private async lerStream(stream: Readable): Promise<{ resposta: string; tokens: number }> {
    let pendente = '';
    let resposta = '';
    let tokens = 0;
    stream.setEncoding('utf8');
    for await (const pedaco of stream) {
      pendente += pedaco;
      const linhas = pendente.split('\n');
      pendente = linhas.pop() ?? '';
      for (const linha of linhas) {
        if (!linha.startsWith('data: ') || linha.includes('[DONE]')) continue;
        try {
          const dados = JSON.parse(linha.slice(6));
          resposta += dados.choices?.[0]?.delta?.content ?? '';
          tokens = dados.usage?.total_tokens ?? tokens;
        } catch {
          /* linha que não é JSON */
        }
      }
    }
    return { resposta: this.chatService.normalizeResponse(resposta), tokens };
  }

  // ---------- Plano e cota ----------

  private async assinaturaAtiva(userId: string): Promise<Assinatura | null> {
    const [masters, comuns] = await Promise.all([
      this.masters.findBy({ userId, ativo: true }),
      this.comuns.find({ where: { userId, ativo: true, status: 'ativo' }, relations: ['clienteMaster'] }),
    ]);
    const proprios = masters.map((m) => m.id);
    const ids = [...proprios, ...comuns.filter((c) => c.clienteMaster?.ativo !== false).map((c) => c.clienteMasterId)];
    if (!ids.length) return null;
    const ativas = (
      await this.assinaturas.find({ where: { userId: In(ids), status: 'ACTIVE' }, relations: ['plano'], order: { createdAt: 'DESC' } })
    ).filter((a) => a.planoId);
    return ativas.find((a) => proprios.includes(a.userId)) ?? ativas[0] ?? null;
  }

  // Mesma conta do POST /chat/stream: tokens da pessoa no mês que termina em nextDueDate.
  private async passouDoLimite(userId: string, assinatura: Assinatura): Promise<boolean> {
    const limite = Number(assinatura.plano?.tokenChat ?? 0);
    if (!limite || !assinatura.nextDueDate) return false;
    const fim = new Date(assinatura.nextDueDate);
    const inicio = new Date(fim);
    inicio.setMonth(inicio.getMonth() - 1);
    return (await this.chatService.getTotalTokensByUserInPeriod(userId, inicio, fim)) >= limite;
  }

  /** Perguntas já feitas pela conta, somando site e WhatsApp. */
  private async usosGratis(userId: string): Promise<number> {
    return this.mensagens
      .createQueryBuilder('m')
      .innerJoin('m.conversation', 'c')
      .where('c.user_id = :userId AND m.role = :role', { userId, role: 'user' })
      .getCount();
  }

  // Nomes e preços ficam na tela do site, que escolhe quais planos mostrar.
  private planos(abertura: string): Envio {
    return {
      texto: `${abertura}\n\nO pagamento é feito no site, com segurança. Assim que o plano ativar, é só voltar a escrever aqui.`,
      link: { titulo: 'Escolher plano', url: `${this.meta.siteUrl}/app/perfil` },
    };
  }

  // ---------- Conexão com a conta ----------
  // O link chega pelo WhatsApp (prova que o telefone é da pessoa) e é confirmado com a sessão do site
  // (prova que a conta é dela). O telefone do cadastro não serve: ninguém verifica se é verdadeiro.

  private async convite(contato: WhatsAppContato, texto: string, titulo = 'Criar conta grátis'): Promise<Envio> {
    let codigo = contato.linkCodigo;
    if (!codigo || !contato.linkExpiraEm || contato.linkExpiraEm.getTime() < Date.now() + HORA) {
      codigo = randomBytes(24).toString('base64url');
      await this.contatos.update(
        { telefone: contato.telefone },
        { linkCodigo: codigo, linkExpiraEm: new Date(Date.now() + VALIDADE_LINK) },
      );
    }
    return { texto, link: { titulo, url: `${this.meta.siteUrl}/conectar-whatsapp#c=${codigo}` } };
  }

  private async contatoDoCodigo(codigo: string): Promise<WhatsAppContato> {
    const contato = await this.contatos.findOneBy({ linkCodigo: codigo });
    if (!contato?.linkExpiraEm || contato.linkExpiraEm.getTime() < Date.now()) {
      throw new BadRequestException('Este link expirou. Mande uma mensagem para a NODON no WhatsApp para receber outro.');
    }
    return contato;
  }

  async consultarCodigo(codigo: string) {
    return { finalTelefone: (await this.contatoDoCodigo(codigo)).telefone.slice(-4) };
  }

  async conectar(userId: string, codigo: string) {
    const contato = await this.contatoDoCodigo(codigo);
    const { telefone } = contato;
    await this.contatos.manager.transaction(async (tx) => {
      // Uma conta usa um WhatsApp por vez
      await tx.update(WhatsAppContato, { userId }, { userId: null, conversationId: null });
      const { affected } = await tx.update(
        WhatsAppContato,
        { telefone, linkCodigo: codigo },
        { userId, conversationId: null, linkCodigo: null, linkExpiraEm: null },
      );
      if (!affected) throw new BadRequestException('Este link já foi usado.');
    });

    if (!contato.saiu) {
      await this.avisarConexao(telefone, userId).catch((e) => console.error(`[whatsapp] boas-vindas: ${e.message}`));
    }
    return this.conexao(userId);
  }

  private async avisarConexao(telefone: string, userId: string) {
    const user = await this.usuarios.findOneBy({ id: userId });
    const nome = primeiroNome(user?.nome);
    const titulo = `Conta conectada${nome ? `, ${nome}` : ''}!`;
    if (await this.assinaturaAtiva(userId)) {
      await this.meta.enviar(telefone, { texto: `*${titulo}*\n\nSeu plano vale aqui também. Pode perguntar por texto, voz ou imagem.` });
      return;
    }
    const restam = Math.max(0, LIMITE_GRATIS - (await this.usosGratis(userId)));
    await this.meta.enviar(
      telefone,
      restam
        ? { texto: `*${titulo}*\n\nVocê tem ${plural(restam)}. Pode perguntar por texto, voz ou imagem.` }
        : this.planos(`${titulo} Suas interações grátis já acabaram. Escolha um plano para continuar, sem pressa.`),
    );
  }

  async conexao(userId: string) {
    const contato = await this.contatos.findOneBy({ userId });
    return {
      ativo: this.meta.ativo,
      numero: this.meta.numero,
      conectado: Boolean(contato),
      finalTelefone: contato?.telefone.slice(-4) ?? null,
      usosGratis: await this.usosGratis(userId),
    };
  }

  async desconectar(userId: string) {
    await this.contatos.update({ userId }, { userId: null, conversationId: null });
    return this.conexao(userId);
  }
}
