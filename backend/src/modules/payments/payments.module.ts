import {
  Injectable,
  NotFoundException,
  BadRequestException,
  UnprocessableEntityException,
  Module,
  Controller,
  Get,
  Post,
  Param,
  Body,
} from '@nestjs/common';
import { ApiTags, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNumber, IsOptional, IsPositive, IsString, MaxLength } from 'class-validator';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { PrismaService } from '../../prisma/prisma.service';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { TenantProtected } from '../../common/decorators/tenant-protected.decorator';
import { releaseTableIfIdle, roundMoney } from '../orders/orders.service';

const PAYMENT_METHODS = ['CASH', 'CARD', 'TRANSFER', 'OTHER'] as const;
/** Orders that can still take money. Cancelled or completed ones cannot. */
const PAYABLE_STATUSES = ['PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'DELIVERED'];

export class CreatePaymentDto {
  @ApiProperty({ example: 25000 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  amount: number;

  @ApiProperty({ enum: PAYMENT_METHODS })
  @IsIn(PAYMENT_METHODS)
  method: (typeof PAYMENT_METHODS)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  transactionRef?: string;
}

@Injectable()
export class PaymentsService {
  constructor(
    private prisma: PrismaService,
    private realtime: RealtimeGateway,
  ) {}

  async findByOrder(orderId: string) {
    const data = await this.prisma.payment.findMany({
      where: { orderId },
      orderBy: { createdAt: 'desc' },
    });
    return { data };
  }

  /**
   * Records a payment and closes the order when it is fully paid.
   *
   * Everything happens in one transaction that first locks the order row
   * (SELECT ... FOR UPDATE). Two cashiers paying the same bill at the same
   * time now queue up: the second one sees the first payment and gets
   * "exceeds remaining balance" instead of charging twice.
   */
  async processPayment(orderId: string, data: CreatePaymentDto) {
    const { payment, closedOrder } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "orders" WHERE id = ${orderId} FOR UPDATE`;

      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { payments: { where: { status: 'PAID' } } },
      });
      if (!order) throw new NotFoundException('Order not found');
      if (!PAYABLE_STATUSES.includes(order.status)) {
        throw new UnprocessableEntityException(`Cannot pay an order that is ${order.status}`);
      }

      const paid = roundMoney(order.payments.reduce((sum, p) => sum + p.amount, 0));
      const remaining = roundMoney(order.total - paid);
      const amount = roundMoney(data.amount);
      if (amount > remaining) {
        throw new BadRequestException(
          `Payment amount (${amount}) exceeds remaining balance (${remaining})`,
        );
      }

      const payment = await tx.payment.create({
        data: {
          orderId,
          amount,
          method: data.method,
          status: 'PAID',
          transactionRef: data.transactionRef,
        },
      });

      let closedOrder = null;
      if (amount === remaining) {
        closedOrder = await tx.order.update({
          where: { id: orderId },
          data: { status: 'COMPLETED', completedAt: new Date() },
          include: { items: true, table: true },
        });
        if (order.tableId) await releaseTableIfIdle(tx, order.tableId);
      }
      return { payment, closedOrder };
    });

    // Tell the kitchen and POS screens the ticket is closed and the table is free.
    if (closedOrder) this.realtime.emitOrderUpdate(closedOrder.branchId, closedOrder);
    return payment;
  }
}

@ApiTags('Payments & Checkout')
@TenantProtected()
@Controller()
export class PaymentsController {
  constructor(private paymentsService: PaymentsService) {}

  @RequirePermissions('payments.read')
  @Get('orders/:orderId/payments')
  async findByOrder(@Param('orderId') orderId: string) {
    return this.paymentsService.findByOrder(orderId);
  }

  @RequirePermissions('payments.create')
  @Post('orders/:orderId/payments')
  async processPayment(@Param('orderId') orderId: string, @Body() body: CreatePaymentDto) {
    const data = await this.paymentsService.processPayment(orderId, body);
    return { data };
  }
}

@Module({
  controllers: [PaymentsController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
