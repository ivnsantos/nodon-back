import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { Readable } from 'stream';
import { GaleriaService } from '../galeria/galeria.service';
import { ChatService } from '../chat/chat.service';
import { Assinatura } from '../assinaturas/entities/assinatura.entity';
import { ClienteMaster } from '../users/entities/cliente-master.entity';
import { UserBase } from '../users/entities/user-base.entity';
import { UserComum } from '../users/entities/user-comum.entity';
import { WhatsAppContato } from './entities/whatsapp-contato.entity';
import { WhatsAppRecebida } from './entities/whatsapp-recebida.entity';
import { PERGUNTAS_VISITANTE, UsoGratisService } from '../chat/uso-gratis.service';
import { Envio, MetaApiService } from './meta-api.service';
import { dividirTexto, MensagemRecebida, normalizarTelefone, paraWhatsApp, simplificar } from './whatsapp-texto';

// Regra do projeto: o chat do site e o WhatsApp são a mesma NODON. Os números e os textos abaixo
// espelham o chat do site (chat/uso-gratis.service.ts e frontend: GuestHomeChat). Mudou lá, mude aqui.
const ACABOU_HOJE = 'Suas perguntas grátis de hoje acabaram. Elas voltam amanhã.';

const HORA = 60 * 60 * 1000;
const JANELA_CONVERSA = 24 * HORA;
const VALIDADE_LINK = 24 * HORA;
const TRAVA = 2 * 60 * 1000;

const ABERTURA = 'Olá! Você será um futuro médico, enfermeiro ou dentista?';
const AREAS = ['Medicina', 'Enfermagem', 'Odontologia'];
const AVISO =
  '_A NODON é uma ferramenta de apoio educacional e informativo. Não substitui consulta, diagnóstico, prescrição ou orientação de um profissional de saúde habilitado._';

const CUMPRIMENTO = /^(oi+e?|ola|opa|eai|e ai|bom dia|boa tarde|boa noite|hello|hey|salve)[\s!.,?]*$/;
const SAIR = /^(sair|parar|pare|stop)[\s!.]*$/;
const VOLTAR = /^(voltar|start|comecar)[\s!.]*$/;
const NOVO_CHAT = /^(novo|novo chat|nova conversa)[\s!.]*$/;
const CONECTAR = /^(quero )?conectar( a)?( minha)? conta( nodon)?[\s!.]*$/;
const PLANOS = /^(ver )?(os )?planos?[\s!.?]*$/;

export type Midia = { tipo: 'imagem' | 'audio'; baixar: () => Promise<string> };

const primeiroNome = (nome?: string | null) => (nome ?? '').trim().split(/\s+/)[0] || '';

@Injectable()
export class WhatsAppChatService {
  constructor(
    private readonly meta: MetaApiService,
    private readonly chatService: ChatService,
    private readonly usoGratis: UsoGratisService,
    private readonly galeria: GaleriaService,
    @InjectRepository(WhatsAppContato) private readonly contatos: Repository<WhatsAppContato>,
    @InjectRepository(WhatsAppRecebida) private readonly recebidas: Repository<WhatsAppRecebida>,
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

  // Mesmo funil da home: algumas perguntas respondidas pela IA, depois a conta grátis.
  private async responderVisitante(
    contato: WhatsAppContato,
    { texto, comando, comecar, soAbertura, midia }: { texto: string; comando: string; comecar: boolean; soAbertura: boolean; midia?: Midia },
  ): Promise<Envio[]> {
    if (CONECTAR.test(comando)) {
      return [await this.convite(contato, 'Vamos conectar sua conta da NODON a este WhatsApp. Toque no botão e confirme.', 'Conectar conta')];
    }
    if (comecar) contato.conversaVisitante = [];
    if (contato.perguntasVisitante >= PERGUNTAS_VISITANTE) {
      return [
        await this.convite(
          contato,
          'Para continuar de graça, crie sua conta ou entre na que você já tem. Com ela você tem perguntas grátis todo dia, sem cartão.',
        ),
      ];
    }

    const boasVindas: Envio = {
      texto: `*Oi, eu sou a NODON: feita para ser a melhor IA da área da saúde.*\n\nSão mais de 50 especialidades em um só lugar, da medicina à enfermagem, odontologia, farmácia, fisioterapia e nutrição.\n\nPergunte por texto, áudio ou imagem. No site você também tem conversa por voz, anotações em pastas e galeria de fotos.\n\nComece agora, é grátis.\n\n${AVISO}`,
    };
    if (soAbertura) {
      const abertura: Envio = { texto: ABERTURA, botoes: AREAS };
      return comecar ? [boasVindas, abertura] : [abertura];
    }

    if (!texto && !midia) return [{ texto: 'Não consegui ler essa mensagem. Pode escrever de novo?' }];
    const { resposta, transcricao, pergunta } = await this.consultarIA(contato.conversaVisitante ?? [], 'visitante', texto, midia, true);
    const numero = contato.perguntasVisitante + 1;
    await this.contatos.update(
      { telefone: contato.telefone },
      {
        perguntasVisitante: numero,
        conversaVisitante: [
          ...(contato.conversaVisitante ?? []),
          { role: 'user' as const, content: pergunta.slice(0, 2000) },
          { role: 'assistant' as const, content: resposta.slice(0, 2000) },
        ].slice(-6),
      },
    );
    const envios = [...(comecar ? [boasVindas] : []), ...this.falar(resposta, transcricao)];
    if (numero >= PERGUNTAS_VISITANTE) {
      envios.push(await this.convite(contato, 'Gostou? Para continuar, crie sua conta grátis. Com ela você tem perguntas grátis todo dia, sem cartão.'));
    }
    return envios;
  }

  private falar(resposta: string, transcricao?: string): Envio[] {
    const ouvi = transcricao ? [{ texto: `_Ouvi: “${transcricao.slice(0, 500)}${transcricao.length > 500 ? '…' : ''}”_` }] : [];
    return [...ouvi, ...dividirTexto(paraWhatsApp(resposta)).map((parte) => ({ texto: parte }))];
  }

  // Conta conectada: as perguntas grátis do dia ou o plano da pessoa.
  private async responderConta(
    contato: WhatsAppContato,
    user: UserBase,
    { texto, comando, comecar, soAbertura, midia }: { texto: string; comando: string; comecar: boolean; soAbertura: boolean; midia?: Midia },
  ): Promise<Envio[]> {
    const nome = primeiroNome(user.nome);
    const assinatura = await this.assinaturaAtiva(user.id);

    if (CONECTAR.test(comando)) return [{ texto: 'Sua conta já está conectada a este WhatsApp. Pode perguntar à vontade.' }];
    if (PLANOS.test(comando) && !assinatura) return [this.planos('Estes são os planos da NODON:')];
    if (soAbertura && comecar) {
      return [{ texto: `*Olá${nome ? `, ${nome}` : ''}! Como posso ajudar hoje?*\n\nPergunte por texto, voz ou imagem.` }];
    }
    if (!texto && !midia) return [{ texto: 'Não consegui ler essa mensagem. Pode escrever de novo?' }];
    if (assinatura && (await this.passouDoLimite(user.id, assinatura))) {
      return [{ texto: 'Limite de tokens do período da assinatura atingido. Aguarde a próxima renovação ou faça upgrade do plano.' }];
    }

    const reserva = await this.usoGratis.reservarConta(user.id);
    if (!reserva.ok) return [this.planos(`${ACABOU_HOJE} Para continuar agora, escolha um plano.`)];
    try {
      const { resposta, transcricao } = await this.perguntarIA(contato, user.id, texto, midia);
      const envios = this.falar(resposta, transcricao);
      if (reserva.estagio === 'planos') envios.push(this.planos(`${ACABOU_HOJE} Para continuar agora, escolha um plano.`));
      return envios;
    } catch (erro) {
      await reserva.desfazer();
      throw erro;
    }
  }

  // Mesma IA e mesmo histórico do site: a conversa aparece na barra lateral da plataforma.
  private async perguntarIA(contato: WhatsAppContato, userId: string, texto: string, midia?: Midia) {
    const historico = contato.conversationId ? await this.chatService.getHistory(contato.conversationId) : [];
    const { resposta, transcricao, tokens, imageUrls, anexo } = await this.consultarIA(historico.slice(-10), userId, texto, midia);

    let conversationId = contato.conversationId;
    if (!conversationId) {
      // Sem clienteMasterId: a conversa fica só com a própria pessoa, não com toda a clínica
      conversationId = (await this.chatService.createConversation(userId)).id;
      await this.contatos.update({ telefone: contato.telefone }, { conversationId });
    }
    await this.chatService.saveMessage(conversationId, 'user', transcricao || texto || '[Imagem enviada]', undefined, imageUrls);
    await this.chatService.saveMessage(conversationId, 'assistant', resposta, tokens);
    if (anexo && midia?.tipo === 'imagem') await this.guardarNaGaleria(userId, anexo);
    return { resposta, transcricao };
  }

  // semGuardar: a foto de quem não tem conta só passa pela IA, sem ir para o armazenamento
  private async consultarIA(
    history: { role: 'user' | 'assistant'; content: string }[],
    dono: string,
    texto: string,
    midia?: Midia,
    semGuardar = false,
  ) {
    const anexo = midia ? await midia.baixar() : undefined;
    const imagem = anexo && midia?.tipo === 'imagem' ? anexo : undefined;
    const resultado: any =
      imagem && semGuardar
        ? await this.chatService.sendMessageWithImages(texto || 'Analise esta imagem da área da saúde e forneça informações relevantes.', [imagem], history)
        : await this.chatService.sendMessageStream({
            message: texto || undefined,
            images: imagem ? [imagem] : undefined,
            audio: anexo && midia?.tipo === 'audio' ? anexo : undefined,
            history,
            clienteMasterId: dono,
          });
    const { resposta, tokens } =
      'response' in resultado ? { resposta: resultado.response as string, tokens: resultado.tokensUsed as number } : await this.lerStream(resultado);
    if (!resposta.trim()) throw new Error('IA sem resposta');
    const transcricao: string | undefined = resultado.transcription;
    return {
      resposta,
      tokens,
      transcricao,
      pergunta: transcricao || texto || '[Imagem enviada]',
      imageUrls: resultado.imageUrls as string[] | undefined,
      anexo,
    };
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
    await this.meta.enviar(telefone, {
      texto: `*${titulo}*\n\nVocê tem perguntas grátis todo dia, somando site e WhatsApp. Pode perguntar por texto, voz ou imagem.`,
    });
  }

  async conexao(userId: string) {
    const contato = await this.contatos.findOneBy({ userId });
    return {
      ativo: this.meta.ativo,
      numero: this.meta.numero,
      conectado: Boolean(contato),
      finalTelefone: contato?.telefone.slice(-4) ?? null,
    };
  }

  async desconectar(userId: string) {
    await this.contatos.update({ userId }, { userId: null, conversationId: null });
    return this.conexao(userId);
  }
}
