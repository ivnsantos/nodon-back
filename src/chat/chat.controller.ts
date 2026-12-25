import { Controller, Post, Body, UseGuards, Res, Get, Query, Request, Param, Inject, forwardRef, ForbiddenException, Headers } from '@nestjs/common';
import type { Response } from 'express';
import { ChatService } from './chat.service';
import { abrirFala, FALADO, Fala, PESO_DA_VOZ, semFala } from './voz';
import { ChatMessageDto, ChatResponseDto } from './dto/chat-message.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AssinaturasService } from '../assinaturas/assinaturas.service';

@Controller('chat')
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    @Inject(forwardRef(() => AssinaturasService))
    private readonly assinaturasService: AssinaturasService,
  ) {}

  @Get('history')
  @UseGuards(JwtAuthGuard)
  async getHistory(@Query('conversationId') conversationId: string, @Request() req) {
    let conversation;

    if (conversationId) {
      // Buscar conversa específica
      conversation = await this.chatService.getConversation(conversationId);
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
    const conversation = await this.chatService.getConversation(conversationId);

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

    // Usar o service para buscar conversas filtradas pelo período da assinatura
    const { conversations, totalTokens, totalTokensPeriodo } = await this.chatService.getConversationsForUser(
      userId,
      clienteMasterId,
    );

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

      // Conversa por voz: ouve antes de criar a conversa, para barulho não virar pergunta
      let ouvido: string | undefined;
      if (chatMessageDto.voz) {
        if (chatMessageDto.audio) {
          ouvido = (await this.chatService.transcribeAudio(chatMessageDto.audio)).trim();
          if (semFala(ouvido)) {
            enviar({ type: 'error', code: 'sem-fala', message: 'Não ouvi bem. Pode repetir?' });
            res.end();
            return;
          }
          chatMessageDto.message = ouvido;
          chatMessageDto.audio = undefined;
          enviar({ type: 'transcription', content: ouvido });
        }
        // Abre a fala já, para estar pronta quando a resposta começar
        fala = abrirFala((audio) => enviar({ type: 'som', audio }));
      }

      // Criar conversa se não existir
      if (!conversationId) {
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
        res.write(`data: ${JSON.stringify({ type: 'done', tokensUsed, response, conversationId, transcription, imageUrls })}\n\n`);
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
          enviar({ type: 'done', tokensUsed, response: normalizedResponse, conversationId, transcription });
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
        fala?.fechar();
        enviar({ type: 'error', message: 'Erro ao processar resposta' });
        res.end();
      });

      stream.on('end', () => void finalizar());
    } catch (error: any) {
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

    // Criar conversa se não existir
    if (!conversationId) {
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
  }
}
