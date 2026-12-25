import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChatModule } from '../chat/chat.module';
import { GaleriaModule } from '../galeria/galeria.module';
import { ChatMessageEntity } from '../chat/entities/chat-message.entity';
import { Assinatura } from '../assinaturas/entities/assinatura.entity';
import { ClienteMaster } from '../users/entities/cliente-master.entity';
import { UserBase } from '../users/entities/user-base.entity';
import { UserComum } from '../users/entities/user-comum.entity';
import { WhatsAppContato } from './entities/whatsapp-contato.entity';
import { WhatsAppRecebida } from './entities/whatsapp-recebida.entity';
import { MetaApiService } from './meta-api.service';
import { WhatsAppChatController } from './whatsapp-chat.controller';
import { WhatsAppChatService } from './whatsapp-chat.service';

/** Chat da NODON no WhatsApp oficial (Meta Cloud API). Os avisos por template continuam em ../whatsapp. */
@Module({
  imports: [
    TypeOrmModule.forFeature([WhatsAppContato, WhatsAppRecebida, ChatMessageEntity, Assinatura, UserBase, ClienteMaster, UserComum]),
    ChatModule,
    GaleriaModule,
  ],
  controllers: [WhatsAppChatController],
  providers: [MetaApiService, WhatsAppChatService],
})
export class WhatsAppChatModule {}
