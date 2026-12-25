import { Module, OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { join } from 'path';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { PlanosModule } from './planos/planos.module';
import { CuponsModule } from './cupons/cupons.module';
import { AssinaturasModule } from './assinaturas/assinaturas.module';
import { AnalisesModule } from './analises/analises.module';
import { HealthModule } from './health/health.module';
import { StorageModule } from './storage/storage.module';
import { ChatModule } from './chat/chat.module';
import { PacientesModule } from './pacientes/pacientes.module';
import { RadiografiasModule } from './radiografias/radiografias.module';
import { DesenhosProfissionaisModule } from './desenhos-profissionais/desenhos-profissionais.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { AnamnesesModule } from './anamneses/anamneses.module';
import { QuestionariosModule } from './questionarios/questionarios.module';
import { TreatmentsModule } from './treatments/treatments.module';
import { AnotacoesModule } from './anotacoes/anotacoes.module';
import { OrcamentosModule } from './orcamentos/orcamentos.module';
import { CalendarioModule } from './calendario/calendario.module';
import { TypeOrmConfigService } from './config/typeorm.config';
import { PlanosService } from './planos/planos.service';
import { SmsModule } from './sms/sms.module';
import { QueueModule } from './queue/queue.module';
import { PastasPacienteModule } from './pastas-paciente/pastas-paciente.module';
import { NecessidadesModule } from './necessidades/necessidades.module';
import { AdminModule } from './admin/admin.module';
import { EvolucaoPacienteModule } from './evolucao-paciente/evolucao-paciente.module';
import { GaleriaModule } from './galeria/galeria.module';
import { WhatsAppChatModule } from './whatsapp-chat/whatsapp-chat.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [
        join(process.cwd(), '.env.local'), // Prioridade para desenvolvimento local
        join(__dirname, '..', '.env.local'),
        join(__dirname, '..', '.env'),
        join(process.cwd(), '.env'),
        join(process.cwd(), 'server-nestjs', '.env'),
        '.env.local',
        '.env',
        '../.env',
      ],
      expandVariables: false,
      ignoreEnvFile: false,
    }),
    TypeOrmModule.forRootAsync({
      useClass: TypeOrmConfigService,
    }),
    AuthModule,
    UsersModule,
    PlanosModule,
    CuponsModule,
    AssinaturasModule,
    AnalisesModule,
    HealthModule,
    StorageModule,
    ChatModule,
    PacientesModule,
    RadiografiasModule,
    DesenhosProfissionaisModule,
    DashboardModule,
    AnamnesesModule,
    QuestionariosModule,
    TreatmentsModule,
    AnotacoesModule,
    OrcamentosModule,
    CalendarioModule,
    QueueModule,
    PastasPacienteModule,
    NecessidadesModule,
    AdminModule,
    EvolucaoPacienteModule,
    GaleriaModule,
    WhatsAppChatModule,
  ],
})
export class AppModule implements OnModuleInit {
  constructor(private planosService: PlanosService) {}

  async onModuleInit() {
    // Popular planos na inicialização
    try {
      await this.planosService.seedPlanos();
      console.log('✅ Planos inicializados');
    } catch (error) {
      console.log('ℹ️ Planos já existem ou erro ao inicializar');
    }
  }
}

