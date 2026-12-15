import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { createHmac, timingSafeEqual } from 'crypto';

export type Envio = {
  texto: string;
  /** até 3 respostas rápidas, 20 caracteres cada */
  botoes?: string[];
  link?: { titulo: string; url: string };
};

const LIMITE_MIDIA = 16 * 1024 * 1024;

/** Conversa com a WhatsApp Cloud API (Meta). Em sandbox nada sai para a Meta. */
@Injectable()
export class MetaApiService {
  readonly modo: 'sandbox' | 'meta';
  readonly numeroId: string;
  readonly siteUrl: string;
  /** Número público, só dígitos, para os links wa.me do site */
  readonly numero: string;
  private readonly token: string;
  private readonly tokenVerificacao: string;
  private readonly segredoApp: string;
  private readonly base: string;

  constructor(config: ConfigService) {
    const ler = (chave: string) => (config.get<string>(chave) ?? '').trim();
    this.modo = ler('WHATSAPP_MODO') === 'meta' ? 'meta' : 'sandbox';
    this.token = ler('WHATSAPP_TOKEN');
    this.numeroId = ler('WHATSAPP_NUMERO_ID');
    this.numero = ler('WHATSAPP_NUMERO').replace(/\D/g, '');
    this.tokenVerificacao = ler('WHATSAPP_TOKEN_VERIFICACAO');
    this.segredoApp = ler('WHATSAPP_SEGREDO_APP');
    this.siteUrl = (ler('WHATSAPP_SITE_URL') || 'https://www.nodon.com.br').replace(/\/$/, '');
    this.base = `https://graph.facebook.com/${ler('WHATSAPP_API_VERSAO') || 'v24.0'}`;
  }

  get ativo(): boolean {
    return this.modo === 'meta' && Boolean(this.token && this.numeroId && this.segredoApp);
  }

  verificacaoValida(modo?: string, token?: string): boolean {
    return modo === 'subscribe' && Boolean(this.tokenVerificacao) && token === this.tokenVerificacao;
  }

  assinaturaValida(corpo: Buffer | undefined, assinatura: string | undefined): boolean {
    if (!this.segredoApp || !corpo || !assinatura) return false;
    const esperado = Buffer.from(`sha256=${createHmac('sha256', this.segredoApp).update(corpo).digest('hex')}`);
    const recebido = Buffer.from(assinatura);
    return esperado.length === recebido.length && timingSafeEqual(esperado, recebido);
  }

  async enviar(telefone: string, envio: Envio): Promise<void> {
    if (!this.ativo) return;
    await this.postar({ messaging_product: 'whatsapp', to: telefone, ...this.corpo(envio) });
  }

  /** Marca como lida e mostra "digitando…". É enfeite: se falhar, a resposta segue. */
  async mostrarDigitando(mensagemId: string): Promise<void> {
    if (!this.ativo) return;
    await this.postar({
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: mensagemId,
      typing_indicator: { type: 'text' },
    }).catch((erro) => console.error(`[whatsapp] digitando: ${erro.message}`));
  }

  /** Baixa foto ou áudio e devolve como data URI, o formato que o chat já recebe do site. */
  async baixarMidia(id: string): Promise<string> {
    const headers = { Authorization: `Bearer ${this.token}` };
    try {
      const { data } = await axios.get(`${this.base}/${encodeURIComponent(id)}`, { headers, timeout: 15000 });
      const arquivo = await axios.get(data.url, {
        headers,
        responseType: 'arraybuffer',
        timeout: 30000,
        maxContentLength: LIMITE_MIDIA,
      });
      // "audio/ogg; codecs=opus" vira "audio/ogg"
      const mime = String(data.mime_type || 'application/octet-stream')
        .split(';')[0]
        .trim();
      return `data:${mime};base64,${Buffer.from(arquivo.data).toString('base64')}`;
    } catch (erro) {
      throw new Error(this.motivo(erro));
    }
  }

  private corpo({ texto, botoes, link }: Envio) {
    if (link) {
      return {
        type: 'interactive',
        interactive: {
          type: 'cta_url',
          body: { text: texto.slice(0, 1024) },
          action: { name: 'cta_url', parameters: { display_text: link.titulo.slice(0, 20), url: link.url } },
        },
      };
    }
    if (botoes?.length) {
      return {
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: texto.slice(0, 1024) },
          action: {
            buttons: botoes.slice(0, 3).map((titulo, i) => ({ type: 'reply', reply: { id: `op_${i}`, title: titulo.slice(0, 20) } })),
          },
        },
      };
    }
    return { type: 'text', text: { body: texto.slice(0, 4096), preview_url: false } };
  }

  private async postar(corpo: object): Promise<void> {
    try {
      await axios.post(`${this.base}/${this.numeroId}/messages`, corpo, {
        headers: { Authorization: `Bearer ${this.token}` },
        timeout: 15000,
      });
    } catch (erro) {
      throw new Error(this.motivo(erro));
    }
  }

  // O erro do axios carrega o token e o telefone: para o log vai só o motivo.
  private motivo(erro: any): string {
    const meta = erro?.response?.data?.error;
    const mensagem = String(meta?.message ?? erro?.code ?? 'sem resposta')
      .replace(/\d{8,}/g, '[número]')
      .slice(0, 200);
    return `Meta respondeu ${erro?.response?.status ?? '-'} código=${meta?.code ?? '-'} ${mensagem}`;
  }
}
