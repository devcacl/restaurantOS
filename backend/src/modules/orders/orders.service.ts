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

export const OPEN_STATUSES = ['PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'DELIVERED'];

/**
 * Frees a table once it has no open orders. The table row is locked first,
 * so when the last two bills of a table close at the same moment the second
 * transaction waits for the first to commit and then counts zero open orders.
 * Without the lock each one sees the other's order as still open and the
 * table stays OCCUPIED forever.
 */
export async function releaseTableIfIdle(tx: Prisma.TransactionClient, tableId: string) {
  await tx.$queryRaw`SELECT id FROM "tables" WHERE id = ${tableId} FOR UPDATE`;
  const open = await tx.order.count({ where: { tableId, status: { in: OPEN_STATUSES } } });
  if (open === 0) {
    await tx.table.update({ where: { id: tableId }, data: { status: 'AVAILABLE' } });
  }
}

/** Prices are stored as floats; round to cents so totals do not drift. */
export const roundMoney = (n: number) => Math.round(n * 100) / 100;

/** Orders cancelled before the kitchen started give their stock back. */
const RESTOCK_ON_CANCEL = ['PENDING', 'CONFIRMED'];

type StockRow = { id: string; branchId: string; productId: string; quantity: number; minimumStock: number };

/**
 * Moves stock for every item of an order in one statement per product, so
 * two orders at once cannot both read the old quantity. Products without an
 * inventory row (e.g. dishes made to order) are not tracked and are skipped.
 * Returns the rows that ended at or under their minimum.
 */
export async function moveStockForOrder(
  tx: Prisma.TransactionClient,
  order: { id: string; branchId: string; items: Array<{ productId: string; quantity: number }> },
  direction: 'OUT' | 'IN',
  userId: string | null,
): Promise<StockRow[]> {
  const perProduct = new Map<string, number>();
  for (const item of order.items) {
    perProduct.set(item.productId, (perProduct.get(item.productId) ?? 0) + item.quantity);
  }

  const low: StockRow[] = [];
  for (const [productId, qty] of perProduct) {
    const delta = direction === 'OUT' ? -qty : qty;
    const [row] = await tx.$queryRaw<StockRow[]>`
      UPDATE "inventory"
      SET quantity = GREATEST(quantity + ${delta}, 0), "updatedAt" = NOW()
      WHERE "branchId" = ${order.branchId} AND "productId" = ${productId}
      RETURNING id, "branchId", "productId", quantity, "minimumStock"`;
    if (!row) continue;
    await tx.inventoryMovement.create({
      data: {
        inventoryId: row.id,
        type: direction,
        quantity: qty,
        reason: direction === 'OUT' ? 'Sold' : 'Order cancelled before cooking',
        referenceType: 'ORDER',
        referenceId: order.id,
        createdBy: userId,
      },
    });
    if (direction === 'OUT' && row.quantity <= row.minimumStock) low.push(row);
  }
  return low;
}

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

  async findAllByBranch(
    branchId: string,
    query: { status?: string[]; tableId?: string; page?: number; limit?: number },
  ) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 50;
    const skip = (page - 1) * limit;

    const where: any = { branchId };
    if (query.status?.length) where.status = { in: query.status };
    // Scoped by branchId above, so another restaurant's table id matches nothing.
    if (query.tableId) where.tableId = query.tableId;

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
      const lowStock = await moveStockForOrder(tx, created, 'OUT', waiterId);
      return { ...created, lowStock };
    });

    const { lowStock, ...created } = order;
    this.realtimeGateway.emitOrderUpdate(branchId, created);
    for (const row of lowStock) this.realtimeGateway.emitLowStockWarning(branchId, row);
    return created;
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
      if (newStatus === 'CANCELLED' && RESTOCK_ON_CANCEL.includes(order.status)) {
        await moveStockForOrder(tx, row, 'IN', null);
      }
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
