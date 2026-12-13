import { Injectable, Module } from '@nestjs/common';
import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { TenantProtected } from '../../common/decorators/tenant-protected.decorator';

@Injectable()
export class DashboardService {
  constructor(private prisma: PrismaService) {}

  /**
   * KPIs computed in the database (count/sum/group by) instead of loading
   * every order into memory, which would get slower with each sale.
   */
  async getDashboardData(restaurantId: string, branchId?: string) {
    const orderWhere: Prisma.OrderWhereInput = { restaurantId, ...(branchId && { branchId }) };
    const branchFilter = branchId ? Prisma.sql`AND "branchId" = ${branchId}` : Prisma.empty;
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const [byStatus, completed, activeTables, lowStock, totalProducts, timeline, topProducts] = await Promise.all([
      this.prisma.order.groupBy({ by: ['status'], where: orderWhere, _count: { _all: true } }),
      this.prisma.order.aggregate({
        where: { ...orderWhere, status: 'COMPLETED' },
        _sum: { total: true },
        _count: { _all: true },
      }),
      this.prisma.table.count({
        where: { status: 'OCCUPIED', branch: { restaurantId }, ...(branchId && { branchId }) },
      }),
      this.prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::bigint AS count FROM "inventory" i
        JOIN "branches" b ON b.id = i."branchId"
        WHERE b."restaurantId" = ${restaurantId}
          ${branchId ? Prisma.sql`AND i."branchId" = ${branchId}` : Prisma.empty}
          AND i.quantity <= i."minimumStock"`,
      this.prisma.product.count({ where: { restaurantId, deletedAt: null } }),
      this.prisma.$queryRaw<Array<{ date: string; revenue: number }>>`
        SELECT to_char(date_trunc('day', "createdAt"), 'YYYY-MM-DD') AS date,
               SUM(total)::float AS revenue
        FROM "orders"
        WHERE "restaurantId" = ${restaurantId} ${branchFilter}
          AND status = 'COMPLETED' AND "createdAt" >= ${since}
        GROUP BY 1 ORDER BY 1`,
      this.prisma.$queryRaw<Array<{ productId: string; name: string; quantity: number; revenue: number }>>`
        SELECT oi."productId", MAX(oi."productName") AS name,
               SUM(oi.quantity)::int AS quantity, SUM(oi.subtotal)::float AS revenue
        FROM "order_items" oi
        JOIN "orders" o ON o.id = oi."orderId"
        WHERE o."restaurantId" = ${restaurantId} ${branchId ? Prisma.sql`AND o."branchId" = ${branchId}` : Prisma.empty}
          AND o.status = 'COMPLETED' AND o."createdAt" >= ${since}
        GROUP BY oi."productId" ORDER BY revenue DESC LIMIT 5`,
    ]);

    const count = (status: string) => byStatus.find((s) => s.status === status)?._count._all ?? 0;
    const sales = completed._sum.total ?? 0;
    const completedOrders = completed._count._all;

    return {
      sales,
      orders: byStatus.reduce((sum, s) => sum + s._count._all, 0),
      completedOrders,
      cancelledOrders: count('CANCELLED'),
      averageOrderValue: completedOrders > 0 ? Math.round((sales / completedOrders) * 100) / 100 : 0,
      activeTables,
      lowStockProducts: Number(lowStock[0]?.count ?? 0),
      totalProducts,
      timeline,
      topProducts,
    };
  }
}

@ApiTags('Dashboard & Reports')
@TenantProtected()
@Controller()
export class DashboardController {
  constructor(private dashboardService: DashboardService) {}

  @ApiOperation({ summary: 'Get dashboard KPI analytics' })
  @RequirePermissions('dashboard.read')
  @Get('restaurants/:restaurantId/dashboard')
  async getDashboard(
    @Param('restaurantId') restaurantId: string,
    @Query('branchId') branchId?: string,
  ) {
    const data = await this.dashboardService.getDashboardData(restaurantId, branchId);
    return { data };
  }
}

@Module({
  controllers: [DashboardController],
  providers: [DashboardService],
  exports: [DashboardService],
})
export class DashboardModule {}
