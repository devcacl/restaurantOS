import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
  ConflictException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { CreateOrderDto, OrderStatus } from './dto/orders.dto';
import { PUBLIC_USER_SELECT } from '../auth/user-context';

/** Prices are stored as floats; round to cents so totals do not drift. */
export const OPEN_STATUSES = ['PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'DELIVERED'];

export async function releaseTableIfIdle(tx: Prisma.TransactionClient, tableId: string) {
  const open = await tx.order.count({ where: { tableId, status: { in: OPEN_STATUSES } } });
  if (open === 0) {
    await tx.table.update({ where: { id: tableId }, data: { status: 'AVAILABLE' } });
  }
}

export const roundMoney = (n: number) => Math.round(n * 100) / 100;

export const VALID_TRANSITIONS: Record<string, string[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['DELIVERED', 'COMPLETED', 'CANCELLED'],
  DELIVERED: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

@Injectable()
export class OrdersService {
  constructor(
    private prisma: PrismaService,
    private realtimeGateway: RealtimeGateway,
  ) {}

  async findAllByBranch(branchId: string, query: { status?: string[]; page?: number; limit?: number }) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 50;
    const skip = (page - 1) * limit;

    const where: any = { branchId };
    if (query.status?.length) where.status = { in: query.status };

    const [items, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: {
          table: true,
          customer: true,
          waiter: { select: PUBLIC_USER_SELECT },
          items: true,
          payments: true,
        },
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.order.count({ where }),
    ]);

    return {
      data: items,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  async findOne(id: string) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: {
        table: true,
        customer: true,
        waiter: { select: PUBLIC_USER_SELECT },
        items: true,
        payments: true,
      },
    });

    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  async create(branchId: string, waiterId: string, data: CreateOrderDto) {
    const branch = await this.prisma.branch.findUnique({ where: { id: branchId } });
    if (!branch) throw new NotFoundException('Branch not found');

    // Every id in the body must belong to this branch's restaurant, or a
    // waiter could sell another tenant's products or seat another's table.
    const productIds = [...new Set(data.items.map((i) => i.productId))];
    const products = await this.prisma.product.findMany({
      where: {
        id: { in: productIds },
        restaurantId: branch.restaurantId,
        deletedAt: null,
        status: 'AVAILABLE',
      },
    });
    const productMap = new Map(products.map((p) => [p.id, p]));
    const missing = productIds.filter((id) => !productMap.has(id));
    if (missing.length > 0) {
      throw new NotFoundException(`Products not available: ${missing.join(', ')}`);
    }

    if (data.tableId) {
      const table = await this.prisma.table.findFirst({ where: { id: data.tableId, branchId } });
      if (!table) throw new NotFoundException('Table not found');
    }
    if (data.customerId) {
      const customer = await this.prisma.customer.findFirst({
        where: { id: data.customerId, restaurantId: branch.restaurantId },
      });
      if (!customer) throw new NotFoundException('Customer not found');
    }

    const orderItemsData = data.items.map((item) => {
      const product = productMap.get(item.productId)!;
      return {
        productId: product.id,
        productName: product.name,
        unitPrice: product.price,
        quantity: item.quantity,
        subtotal: roundMoney(product.price * item.quantity),
        notes: item.notes,
      };
    });
    const subtotal = roundMoney(orderItemsData.reduce((sum, i) => sum + i.subtotal, 0));

    const order = await this.prisma.$transaction(async (tx) => {
      const created = await tx.order.create({
        data: {
          restaurantId: branch.restaurantId,
          branchId: branch.id,
          tableId: data.tableId,
          customerId: data.customerId,
          waiterId,
          subtotal,
          total: subtotal,
          notes: data.notes,
          status: 'PENDING',
          items: { create: orderItemsData },
        },
        include: { items: true, table: true },
      });
      if (data.tableId) {
        await tx.table.update({ where: { id: data.tableId }, data: { status: 'OCCUPIED' } });
      }
      return created;
    });

    this.realtimeGateway.emitOrderUpdate(branchId, order);
    return order;
  }

  async updateStatus(id: string, newStatus: OrderStatus) {
    const order = await this.findOne(id);
    const allowed = VALID_TRANSITIONS[order.status] || [];

    if (!allowed.includes(newStatus)) {
      throw new UnprocessableEntityException(
        `Invalid order status transition from ${order.status} to ${newStatus}`,
      );
    }

    const updateData: Prisma.OrderUpdateManyMutationInput = { status: newStatus };
    if (newStatus === 'COMPLETED') updateData.completedAt = new Date();
    if (newStatus === 'CANCELLED') updateData.cancelledAt = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      // Optimistic lock: only update if nobody changed the status since we read it.
      const { count } = await tx.order.updateMany({
        where: { id, status: order.status },
        data: updateData,
      });
      if (count === 0) {
        throw new ConflictException('Order was changed by someone else, reload and try again');
      }
      const row = await tx.order.findUniqueOrThrow({
        where: { id },
        include: { items: true, table: true },
      });
      // Free the table once its last open order is closed.
      if ((newStatus === 'COMPLETED' || newStatus === 'CANCELLED') && order.tableId) {
        await releaseTableIfIdle(tx, order.tableId);
      }
      return row;
    });

    // Broadcast Realtime Event to KDS & POS
    this.realtimeGateway.emitOrderUpdate(order.branchId, updated);

    return updated;
  }
}
