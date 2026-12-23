import { Module } from '@nestjs/common';
import { VoiceController } from './voice.controller';
import { SarvamService } from './sarvam.service';
import { AiModule } from '../ai/ai.module';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AiModule, AuthModule],
  controllers: [VoiceController],
  providers: [SarvamService],
})
export class VoiceModule {}
