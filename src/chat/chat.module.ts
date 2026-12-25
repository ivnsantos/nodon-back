import { Module, forwardRef } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';
import { ChatConversation } from './entities/chat-conversation.entity';
import { ChatMessageEntity } from './entities/chat-message.entity';
import { ChatContador } from './entities/contador.entity';
import { UsoGratisService } from './uso-gratis.service';
import { Assinatura } from '../assinaturas/entities/assinatura.entity';
import { AssinaturasModule } from '../assinaturas/assinaturas.module';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([ChatConversation, ChatMessageEntity, ChatContador, Assinatura]),
    forwardRef(() => AssinaturasModule),
    StorageModule,
  ],
  controllers: [ChatController],
  providers: [ChatService, UsoGratisService],
  exports: [ChatService, UsoGratisService],
})
export class ChatModule {}
