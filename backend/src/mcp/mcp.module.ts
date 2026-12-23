import { forwardRef, Module } from '@nestjs/common';
import { McpController } from './mcp.controller';
import { McpServerService } from './mcp-server.service';
import { McpSessionService } from './mcp-session.service';
import { McpToolRegistryService } from './mcp-tool-registry.service';
import { McpAuthMiddleware } from './mcp-auth.middleware';
import { AuthModule } from '../auth/auth.module';
import { RestaurantsModule } from '../restaurants/restaurants.module';
import { CartModule } from '../cart/cart.module';
import { OrdersModule } from '../orders/orders.module';
import { ConfirmationsModule } from '../confirmations/confirmations.module';
import { AiModule } from '../ai/ai.module';

@Module({
  imports: [AuthModule, RestaurantsModule, CartModule, OrdersModule, ConfirmationsModule, forwardRef(() => AiModule)],
  controllers: [McpController],
  providers: [McpServerService, McpSessionService, McpToolRegistryService, McpAuthMiddleware],
  exports: [McpToolRegistryService, McpServerService],
})
export class McpModule {}
