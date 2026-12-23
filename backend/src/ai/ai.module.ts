import { forwardRef, Module } from '@nestjs/common';
import { DietaryGuardService } from './guardrails/dietary-guard.service';
import { AllergenGuardService } from './guardrails/allergen-guard.service';
import { BudgetGuardService } from './guardrails/budget-guard.service';
import { PromptInjectionGuardService } from './guardrails/prompt-injection-guard.service';
import { ToolPolicyService } from './guardrails/tool-policy.service';
import { GroqProvider } from './providers/groq.provider';
import { GeminiProvider } from './providers/gemini.provider';
import { AiProviderFactory } from './providers/ai-provider.factory';
import { CircuitBreakerService } from './providers/circuit-breaker.service';
import { GenieAgentService } from './agent/genie-agent.service';
import { AgentStateService } from './agent/agent-state.service';
import { ConversationService } from './agent/conversation.service';
import { IntentParserService } from './agent/intent-parser.service';
import { ToolExecutorService } from './agent/tool-executor.service';
import { PromptBuilderService } from './agent/prompt-builder.service';
import { MongooseModule } from '@nestjs/mongoose';
import { Conversation, ConversationSchema } from './agent/schemas/conversation.schema';
import { AuthModule } from '../auth/auth.module';
import { McpModule } from '../mcp/mcp.module';
import { EventsModule } from '../events/events.module';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Conversation.name, schema: ConversationSchema }]),
    AuthModule,
    forwardRef(() => McpModule),
    EventsModule,
    UsersModule,
  ],
  providers: [
    DietaryGuardService,
    AllergenGuardService,
    BudgetGuardService,
    PromptInjectionGuardService,
    ToolPolicyService,
    GroqProvider,
    GeminiProvider,
    AiProviderFactory,
    CircuitBreakerService,
    GenieAgentService,
    AgentStateService,
    ConversationService,
    IntentParserService,
    ToolExecutorService,
    PromptBuilderService,
  ],
  exports: [
    DietaryGuardService,
    AllergenGuardService,
    BudgetGuardService,
    PromptInjectionGuardService,
    ToolPolicyService,
    AiProviderFactory,
    GenieAgentService,
  ],
})
export class AiModule {}
