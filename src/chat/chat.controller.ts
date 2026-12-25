import { Readable } from 'stream';
import { Controller, Post, Body, UseGuards, Res, Get, Query, Request, Param, Inject, forwardRef, ForbiddenException, Headers, ParseUUIDPipe } from '@nestjs/common';
import type { Response } from 'express';
import { ChatService } from './chat.service';
import { ImportarConversaDto, VisitanteDto } from './dto/visitante.dto';
import { limparConversa, Reserva, UsoGratisService } from './uso-gratis.service';
import { abrirFala, FALADO, Fala, PESO_DA_VOZ, semFala } from './voz';
import { ChatMessageDto, ChatResponseDto } from './dto/chat-message.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AssinaturasService } from '../assinaturas/assinaturas.service';

const ACABOU_HOJE = 'Suas perguntas grátis de hoje acabaram. Elas voltam amanhã. Para continuar agora, escolha um plano.';

@Controller('chat')
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    @Inject(forwardRef(() => AssinaturasService))
    private readonly assinaturasService: AssinaturasService,
    private readonly usoGratis: UsoGratisService,
  ) {}

  @Get('history')
  @UseGuards(JwtAuthGuard)
  async getHistory(@Query('conversationId') conversationId: string, @Request() req) {
    let conversation;

    if (conversationId) {
      // Buscar conversa específica
      if (await this.chatService.ehDonoDaConversa(conversationId, req.user.id)) {
        conversation = await this.chatService.getConversation(conversationId);
      }
    } else {
      // Buscar conversa mais recente do usuário
      const conversations = await this.chatService.getConversationsByUser(req.user.id);
      if (conversations.length > 0) {
        conversation = await this.chatService.getConversation(conversations[0].id);
      }
    }

    if (!conversation) {
      return {
        statusCode: 200,
        message: 'Success',
        data: {
          conversationId: null,
          messages: [],
        },
      };
    }

    return {
      statusCode: 200,
      message: 'Success',
      data: {
        conversationId: conversation.id,
        title: conversation.title,
        messages: conversation.messages?.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          imageUrls: m.imageUrls || null,
          createdAt: m.createdAt,
        })) || [],
      },
    };
  }

  @Get('history/:id')
  @UseGuards(JwtAuthGuard)
  async getHistoryById(@Param('id') conversationId: string, @Request() req) {
    const conversation = (await this.chatService.ehDonoDaConversa(conversationId, req.user.id))
      ? await this.chatService.getConversation(conversationId)
      : null;

    if (!conversation) {
      return {
        statusCode: 200,
        message: 'Success',
        data: {
          conversationId: null,
          messages: [],
        },
      };
    }

    return {
      statusCode: 200,
      message: 'Success',
      data: {
        conversationId: conversation.id,
        title: conversation.title,
        messages: conversation.messages?.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          imageUrls: m.imageUrls || null,
          createdAt: m.createdAt,
        })) || [],
      },
    };
  }

  @Get('conversations/periodo')
  @UseGuards(JwtAuthGuard)
  async getConversacoesPeriodo(@Request() req) {
    const userId = req.user.id;
    const clienteMasterId = req.user.clientesMasterIds?.[0] || null;

    const { conversations, totalTokens, totalTokensPeriodo, dataInicio, dataFim } =
      await this.chatService.getConversationsForUser(userId, clienteMasterId);

    const result = conversations.map((c) => ({
      id: c.id,
      title: c.title,
      totalTokens: c.totalTokens || 0,
      updatedAt: c.updatedAt,
      createdAt: c.createdAt,
    }));

    return {
      statusCode: 200,
      message: 'Success',
      data: {
        periodo: {
          inicio: dataInicio ? dataInicio.toISOString().split('T')[0] : null,
          fim: dataFim ? dataFim.toISOString().split('T')[0] : null,
        },
        conversations: result,
        totalUsedTokens: totalTokens,
        totalUsedTokensPeriodo: totalTokensPeriodo,
      },
    };
  }

  @Get('conversations')
  @UseGuards(JwtAuthGuard)
  async getConversations(@Request() req, @Headers('x-cliente-master-id') clienteMasterIdHeader?: string) {
    const userId = req.user.id;
    const clienteMasterId = clienteMasterIdHeader || req.user.clientesMasterIds?.[0] || null;

    // Histórico completo da pessoa; só a conta de tokens segue o período da assinatura
    const [conversations, { totalTokens, totalTokensPeriodo }] = await Promise.all([
      this.chatService.getConversationsByUser(userId),
      this.chatService.getConversationsForUser(userId, clienteMasterId),
    ]);

    const result = conversations.map((c) => ({
      id: c.id,
      title: c.title,
      totalTokens: c.totalTokens || 0,
      updatedAt: c.updatedAt,
      createdAt: c.createdAt,
    }));

    return {
      statusCode: 200,
      message: 'Success',
      data: {
        conversations: result,
        totalUsedTokens: totalTokens,
        totalUsedTokensPeriodo: totalTokensPeriodo,
      },
    };
  }


  /** Em que ponto do funil o visitante está, para a tela abrir certa. */
  @Get('visitante/:id')
  async estagioVisitante(@Param('id', ParseUUIDPipe) id: string) {
    return { estagio: await this.usoGratis.estagioDoVisitante(id) };
  }

  @Get('estagio')
  @UseGuards(JwtAuthGuard)
  async estagio(@Request() req) {
    return { estagio: await this.usoGratis.estagioDaConta(req.user.id) };
  }

  /** Leva para a conta nova a conversa que começou na home. */
  @Post('importar')
  @UseGuards(JwtAuthGuard)
  async importar(@Request() req, @Body() dados: ImportarConversaDto) {
    const mensagens = limparConversa(dados.mensagens, 12, 8000);
    if (!mensagens.some((m) => m.role === 'user') || !(await this.usoGratis.podeImportar(req.user.id))) return { conversationId: null };
    const { id } = await this.chatService.createConversation(req.user.id);
    for (const { role, content } of mensagens) await this.chatService.saveMessage(id, role, content);
    return { conversationId: id };
  }

  /** Visitante da home (sem conta): a mesma IA, com poucas perguntas. Nada fica salvo. */
  @Post('visitante')
  async visitante(@Body() dados: VisitanteDto, @Res() res: Response, @Request() req) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');
    const enviar = (dado: any) => {
      if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(dado)}\n\n`);
    };
    let fala: Fala | null = null;
    let reserva: Reserva | null = null;
    let respondeu = false;
    res.on('close', () => fala?.fechar());

    try {
      if (!dados.message?.trim() && !dados.audio && !dados.images?.length) {
        enviar({ type: 'error', message: 'É necessário enviar uma mensagem, áudio ou imagem' });
        return;
      }
      const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.ip).split(',')[0].trim();
      reserva = await this.usoGratis.reservarVisitante(dados.visitante, ip);
      if (!reserva.ok) {
        enviar({ type: 'error', code: 'cadastro', message: 'Crie sua conta grátis para continuar. É rapidinho e sem cartão.' });
        return;
      }
      let message = dados.message?.trim() ?? '';
      if (dados.audio) {
        const ouvido = (await this.chatService.transcribeAudio(dados.audio)).trim();
        if (semFala(ouvido)) {
          enviar({ type: 'error', code: 'sem-fala', message: 'Não ouvi bem. Pode repetir?' });
          return;
        }
        message = [message, ouvido].filter(Boolean).join('\n').slice(0, 4000);
        enviar({ type: 'transcription', content: message });
      }
      if (dados.voz) fala = abrirFala((audio) => enviar({ type: 'som', audio }));

      const history = limparConversa(dados.history, 6, 2000);
      const instrucao = dados.voz ? FALADO : '';
      let resposta = '';
      if (dados.images?.length) {
        // A foto do visitante só passa pela IA: não vai para o armazenamento
        resposta = (
          await this.chatService.sendMessageWithImages(
            message || 'Analise esta imagem da área da saúde e forneça informações relevantes.',
            dados.images,
            history,
            instrucao,
          )
        ).response;
        fala?.texto(resposta);
      } else {
        const stream = (await this.chatService.sendMessageStream({ message, history, clienteMasterId: 'visitante' }, instrucao)) as Readable;
        let pendente = '';
        stream.setEncoding('utf8');
        for await (const pedaco of stream) {
          if (res.destroyed) return;
          const linhas = (pendente + pedaco).split('\n');
          pendente = linhas.pop() ?? '';
          for (const linha of linhas) {
            if (!linha.startsWith('data: ') || linha.includes('[DONE]')) continue;
            let delta = '';
            try {
              delta = JSON.parse(linha.slice(6)).choices?.[0]?.delta?.content ?? '';
            } catch {
              /* linha que não é JSON */
            }
            if (!delta) continue;
            resposta += delta;
            if (resposta.trim()) respondeu = true; // já leu parte: sair no meio não devolve a pergunta
            enviar({ type: 'chunk', content: delta });
            fala?.texto(delta);
          }
        }
      }
      if (!resposta.trim()) throw new Error('IA sem resposta');
      respondeu = true;
      enviar({ type: 'done', response: this.chatService.normalizeResponse(resposta), estagio: reserva.estagio });
      if (fala) enviar({ type: 'som-fim', ok: (await fala.terminar()).ok });
    } catch (error: any) {
      console.error('[visitante]', error.message);
      enviar({ type: 'error', message: 'Não consegui responder agora. Tente de novo em instantes.' });
    } finally {
      if (reserva?.ok && !respondeu) await reserva.desfazer().catch((e) => console.error('[visitante] contador:', e.message));
      fala?.fechar();
      res.end();
    }
  }

  @Post('stream')
  @UseGuards(JwtAuthGuard)
  async sendMessageStream(@Body() chatMessageDto: ChatMessageDto, @Res() res: Response, @Request() req) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    let conversationId = chatMessageDto.conversationId;
    const clienteMasterId = chatMessageDto.clienteMasterId;

    const enviar = (dado: any) => {
      if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(dado)}\n\n`);
    };
    let fala: Fala | null = null;
    res.on('close', () => fala?.fechar());
    let reserva: Reserva | null = null;
    // Não respondeu: devolve a pergunta grátis
    const devolver = () => reserva?.desfazer().catch((e) => console.error('[chat] contador:', e.message));
    // A resposta escrita já foi: espera a fala acabar, desconta do plano e encerra
    const encerrar = async () => {
      if (fala) {
        const { ok, tokens } = await fala.terminar();
        if (tokens) await this.chatService.somarTokens(conversationId!, tokens * PESO_DA_VOZ).catch((e) => console.error('[voz] tokens:', e.message));
        enviar({ type: 'som-fim', ok });
      }
      res.end();
    };

    try {
      // Validar que tem pelo menos uma entrada (mensagem, áudio ou imagem)
      if (!chatMessageDto.message && !chatMessageDto.audio && (!chatMessageDto.images || chatMessageDto.images.length === 0)) {
        res.write(`data: ${JSON.stringify({ type: 'error', message: 'É necessário enviar uma mensagem, áudio ou imagem' })}\n\n`);
        res.end();
        return;
      }

      // Verificar limite de tokens do mês
      if (clienteMasterId) {
        try {
          const dashboardInfo = await this.assinaturasService.getDashboardInfo(clienteMasterId, req.user.tipo);
          const limitePlano = dashboardInfo?.tokensChat?.limitePlano || 0;
          
          if (limitePlano > 0) {
            // Busca a assinatura para obter o nextDueDate (fim do período)
            const assinatura = await this.assinaturasService.findByUserId(clienteMasterId);
            if (assinatura && assinatura.nextDueDate) {
              // nextDueDate é o FIM do período da assinatura
              const dataFimAssinatura = new Date(assinatura.nextDueDate);
              
              // INÍCIO é 1 mês antes do nextDueDate
              const dataInicioAssinatura = new Date(dataFimAssinatura);
              dataInicioAssinatura.setMonth(dataInicioAssinatura.getMonth() - 1);
              
              const tokensUsadosPeriodo = await this.chatService.getTotalTokensByUserInPeriod(
                req.user.id,
                dataInicioAssinatura,
                dataFimAssinatura
              );
              
              if (tokensUsadosPeriodo >= limitePlano) {
                res.write(`data: ${JSON.stringify({ type: 'error', message: 'Limite de tokens do período da assinatura atingido. Aguarde a próxima renovação ou faça upgrade do plano.' })}\n\n`);
                res.end();
                return;
              }
            }
          }
        } catch (error) {
          console.warn('⚠️ Não foi possível verificar limite de tokens:', error.message);
        }
      }

      // Sem plano: perguntas grátis do dia
      reserva = await this.usoGratis.reservarConta(req.user.id);
      if (!reserva.ok) {
        enviar({ type: 'error', code: 'planos', message: ACABOU_HOJE });
        res.end();
        return;
      }

      // Ouve antes de criar a conversa, para barulho não virar pergunta
      let ouvido: string | undefined;
      if (chatMessageDto.audio) {
        const transcricao = (await this.chatService.transcribeAudio(chatMessageDto.audio)).trim();
        if (semFala(transcricao)) {
          await devolver();
          enviar({ type: 'error', code: 'sem-fala', message: 'Não ouvi bem. Pode repetir?' });
          res.end();
          return;
        }
        // O que a pessoa digitou antes de gravar vai junto
        ouvido = [chatMessageDto.message?.trim(), transcricao].filter(Boolean).join('\n');
        chatMessageDto.message = ouvido;
        chatMessageDto.audio = undefined;
        enviar({ type: 'transcription', content: ouvido });
      }
      // Abre a fala já, para estar pronta quando a resposta começar
      if (chatMessageDto.voz) fala = abrirFala((audio) => enviar({ type: 'som', audio }));

      // Criar conversa se não existir (ou se o id não for de uma conversa da própria pessoa)
      if (!conversationId || !(await this.chatService.ehDonoDaConversa(conversationId, req.user.id))) {
        const conversation = await this.chatService.createConversation(req.user.id, clienteMasterId);
        conversationId = conversation.id;
      }

      // Buscar histórico da conversa para enviar à API
      const history = await this.chatService.getHistory(conversationId);
      chatMessageDto.history = history.slice(-10); // Últimas 10 mensagens

      const result = await this.chatService.sendMessageStream(chatMessageDto, chatMessageDto.voz ? FALADO : '');

      // Enviar conversationId no início
      res.write(`data: ${JSON.stringify({ type: 'conversationId', conversationId })}\n\n`);

      // Verificar se é um stream ou resposta direta (quando tem imagens)
      if ('response' in result) {
        // Resposta direta (imagens processadas com GPT-4o)
        const { response, tokensUsed, imageUrls } = result as any;
        const transcription = (result as any).transcription || ouvido;
        
        // Determinar a mensagem do usuário para salvar
        const userMessage = transcription || chatMessageDto.message || '[Imagem enviada]';
        
        // Salvar mensagem do usuário com as imagens
        await this.chatService.saveMessage(conversationId, 'user', userMessage, undefined, imageUrls);
        
        // Salvar resposta do assistente
        await this.chatService.saveMessage(conversationId, 'assistant', response, tokensUsed);
        
        // Enviar transcrição se houver
        if (transcription) {
          res.write(`data: ${JSON.stringify({ type: 'transcription', content: transcription })}\n\n`);
        }
        
        // Enviar URLs das imagens se houver
        if (imageUrls && imageUrls.length > 0) {
          res.write(`data: ${JSON.stringify({ type: 'imageUrls', urls: imageUrls })}\n\n`);
        }
        
        // Enviar resposta completa
        res.write(`data: ${JSON.stringify({ type: 'done', tokensUsed, response, conversationId, transcription, imageUrls, estagio: reserva.estagio })}\n\n`);
        fala?.texto(response);
        await encerrar();
        return;
      }

      // É um stream (DeepSeek)
      const stream = result;
      let fullResponse = '';
      let tokensUsed = 0;
      const transcription = (stream as any).transcription || ouvido;

      // Determinar a mensagem do usuário para salvar
      const userMessage = transcription || chatMessageDto.message || '';
      
      // Salvar mensagem do usuário
      await this.chatService.saveMessage(conversationId, 'user', userMessage);

      // Enviar transcrição se houver
      if (transcription) {
        res.write(`data: ${JSON.stringify({ type: 'transcription', content: transcription })}\n\n`);
      }

      let finalizou = false;
      const finalizar = async () => {
        if (finalizou) return;
        finalizou = true;
        try {
          const normalizedResponse = this.chatService.normalizeResponse(fullResponse);
          await this.chatService.saveMessage(conversationId!, 'assistant', normalizedResponse, tokensUsed);
          enviar({ type: 'done', tokensUsed, response: normalizedResponse, conversationId, transcription, estagio: reserva?.estagio });
          await encerrar();
        } catch (error: any) {
          console.error('Erro ao concluir a resposta:', error);
          fala?.fechar();
          enviar({ type: 'error', message: 'Erro ao processar resposta' });
          res.end();
        }
      };

      // A rede corta as linhas no meio: guarda o pedaço incompleto (e o acento cortado) para o próximo
      let pendente = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk: string) => {
        const lines = (pendente + chunk).split('\n');
        pendente = lines.pop() ?? '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6).trim();
          if (data === '[DONE]') {
            void finalizar();
            return;
          }

          try {
            const parsed = JSON.parse(data);
            const delta = parsed.choices?.[0]?.delta?.content;

            if (delta) {
              fullResponse += delta;
              enviar({ type: 'chunk', content: delta });
              fala?.texto(delta);
            }

            if (parsed.usage?.total_tokens) {
              tokensUsed = parsed.usage.total_tokens;
            }
          } catch (e) {
            // Ignorar linhas inválidas
          }
        }
      });

      stream.on('error', (error) => {
        console.error('Erro no stream:', error);
        if (finalizou) return;
        finalizou = true;
        void devolver();
        fala?.fechar();
        enviar({ type: 'error', message: 'Erro ao processar resposta' });
        res.end();
      });

      stream.on('end', () => void finalizar());
    } catch (error: any) {
      await devolver();
      fala?.fechar();
      res.write(`data: ${JSON.stringify({ type: 'error', message: error.message })}\n\n`);
      res.end();
    }
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  async sendMessage(@Body() chatMessageDto: ChatMessageDto, @Request() req): Promise<ChatResponseDto> {
    let conversationId = chatMessageDto.conversationId;
    const clienteMasterId = chatMessageDto.clienteMasterId;

    // Verificar limite de tokens do mês
    if (clienteMasterId) {
      try {
        const dashboardInfo = await this.assinaturasService.getDashboardInfo(clienteMasterId, req.user.tipo);
        const limitePlano = dashboardInfo?.tokensChat?.limitePlano || 0;
        
        if (limitePlano > 0) {
          // Busca a assinatura para obter o nextDueDate (fim do período)
          const assinatura = await this.assinaturasService.findByUserId(clienteMasterId);
          if (assinatura && assinatura.nextDueDate) {
            // nextDueDate é o FIM do período da assinatura
            const dataFimAssinatura = new Date(assinatura.nextDueDate);
            
            // INÍCIO é 1 mês antes do nextDueDate
            const dataInicioAssinatura = new Date(dataFimAssinatura);
            dataInicioAssinatura.setMonth(dataInicioAssinatura.getMonth() - 1);
            
            const tokensUsadosPeriodo = await this.chatService.getTotalTokensByUserInPeriod(
              req.user.id, 
              dataInicioAssinatura,
              dataFimAssinatura
            );
            
            if (tokensUsadosPeriodo >= limitePlano) {
              throw new ForbiddenException('Limite de tokens do período da assinatura atingido. Aguarde a próxima renovação ou faça upgrade do plano.');
            }
          }
        }
      } catch (error) {
        if (error instanceof ForbiddenException) throw error;
        console.warn('⚠️ Não foi possível verificar limite de tokens:', error.message);
      }
    }

    // Sem plano: perguntas grátis do dia
    const reserva = await this.usoGratis.reservarConta(req.user.id);
    if (!reserva.ok) throw new ForbiddenException(ACABOU_HOJE);
    try {
      // Criar conversa se não existir (ou se o id não for de uma conversa da própria pessoa)
      if (!conversationId || !(await this.chatService.ehDonoDaConversa(conversationId, req.user.id))) {
        const conversation = await this.chatService.createConversation(req.user.id, clienteMasterId);
        conversationId = conversation.id;
      }

      // Salvar mensagem do usuário
      await this.chatService.saveMessage(conversationId, 'user', chatMessageDto.message || '');

      // Buscar histórico
      const history = await this.chatService.getHistory(conversationId);
      chatMessageDto.history = history.slice(-10);

      const response = await this.chatService.sendMessage(chatMessageDto);

      // Salvar resposta do assistente
      await this.chatService.saveMessage(conversationId, 'assistant', response.response, response.tokensUsed);

      return {
        ...response,
        conversationId,
      } as any;
    } catch (error) {
      await reserva.desfazer();
      throw error;
    }
  }
}
