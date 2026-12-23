import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfirmationsService } from './confirmations.service';
import { OrderConfirmation, OrderConfirmationSchema } from './schemas/order-confirmation.schema';

@Module({
  imports: [MongooseModule.forFeature([{ name: OrderConfirmation.name, schema: OrderConfirmationSchema }])],
  providers: [ConfirmationsService],
  exports: [ConfirmationsService],
})
export class ConfirmationsModule {}
