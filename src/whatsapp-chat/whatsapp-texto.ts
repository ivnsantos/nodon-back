// Funções puras do canal WhatsApp: telefone, formatação e leitura do webhook.

// Telefone sempre em dígitos com DDI. O WhatsApp costuma entregar celular brasileiro sem o 9
// da frente (55 + DDD + 8 dígitos): aqui o 9 volta, para a mesma pessoa ter sempre a mesma chave.
export function normalizarTelefone(telefone: string): string {
  const digitos = telefone.replace(/\D/g, '');
  const comPais = digitos.length === 10 || digitos.length === 11 ? `55${digitos}` : digitos;
  if (comPais.length === 12 && comPais.startsWith('55') && /[6-9]/.test(comPais[4])) {
    return `${comPais.slice(0, 4)}9${comPais.slice(4)}`;
  }
  return comPais;
}

export const simplificar = (texto: string): string =>
  texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();

// O chat do site mostra markdown; o WhatsApp tem marcação própria.
export function paraWhatsApp(markdown: string): string {
  return markdown
    .replace(/^[ \t]*[-*_]{3,}[ \t]*$/gm, '')
    .replace(/^#{1,6}[ \t]+(.+?)[ \t]*#*$/gm, (_, titulo) => `*${titulo.replace(/\*+/g, '')}*`)
    .replace(/^([ \t]*)[*+][ \t]+/gm, '$1- ')
    .replace(/\*\*\*(.+?)\*\*\*/g, '*_$1_*')
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/__(.+?)__/g, '*$1*')
    .replace(/~~(.+?)~~/g, '~$1~')
    .replace(/!?\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1 ($2)')
    .replace(/^\|[\s:|-]+\|[ \t]*$/gm, '')
    .replace(/^\|(.+)\|[ \t]*$/gm, (_, linha) =>
      linha
        .split('|')
        .map((celula: string) => celula.trim())
        .filter(Boolean)
        .join(' | '),
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// A Meta aceita até 4096 caracteres por mensagem: quebra em parágrafo, linha ou espaço.
export function dividirTexto(texto: string, limite = 3800): string[] {
  const partes: string[] = [];
  let resto = texto.trim();
  while (resto.length > limite) {
    const trecho = resto.slice(0, limite);
    const corte =
      [trecho.lastIndexOf('\n\n'), trecho.lastIndexOf('\n'), trecho.lastIndexOf(' ')].find((i) => i > limite / 2) ?? limite;
    partes.push(resto.slice(0, corte).trim());
    resto = resto.slice(corte).trim();
  }
  if (resto) partes.push(resto);
  return partes;
}

export type MensagemRecebida = {
  id: string;
  de: string;
  texto: string;
  midia?: { id: string; tipo: 'imagem' | 'audio' };
  naoSuportada?: boolean;
};

/** Mensagens do webhook. Só as do nosso número: um app da Meta pode atender vários. */
export function lerWebhook(corpo: any, numeroId: string): MensagemRecebida[] {
  const recebidas: MensagemRecebida[] = [];
  for (const entrada of corpo?.entry ?? []) {
    for (const mudanca of entrada?.changes ?? []) {
      const valor = mudanca?.value;
      if (!valor || valor.metadata?.phone_number_id !== numeroId) continue;
      for (const status of valor.statuses ?? []) {
        if (status.status !== 'failed') continue;
        const erros = (status.errors ?? []).map((e: any) => `${e.code ?? '-'} ${e.title ?? ''}`.trim()).join('; ');
        console.error(`[whatsapp] entrega falhou: ${erros || '-'}`);
      }
      for (const m of valor.messages ?? []) {
        if (!m?.id || !m?.from) continue;
        const base = { id: m.id, de: m.from };
        if (m.type === 'text') {
          recebidas.push({ ...base, texto: m.text?.body ?? '' });
        } else if (m.type === 'button') {
          recebidas.push({ ...base, texto: m.button?.text ?? '' });
        } else if (m.type === 'interactive') {
          recebidas.push({ ...base, texto: m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? '' });
        } else if (m.type === 'image' && m.image?.id) {
          recebidas.push({ ...base, texto: m.image.caption ?? '', midia: { id: m.image.id, tipo: 'imagem' } });
        } else if (m.type === 'audio' && m.audio?.id) {
          recebidas.push({ ...base, texto: '', midia: { id: m.audio.id, tipo: 'audio' } });
        } else if (m.type !== 'reaction' && m.type !== 'system') {
          recebidas.push({ ...base, texto: '', naoSuportada: true });
        }
      }
    }
  }
  return recebidas;
}
