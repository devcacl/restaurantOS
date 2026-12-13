import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  Module,
  Controller,
  Get,
  Post,
  Param,
  Body,
  Query,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { TenantProtected } from '../../common/decorators/tenant-protected.decorator';
import { AuthenticatedUser } from '../auth/user-context';
import { RealtimeGateway } from '../realtime/realtime.gateway';

const MOVEMENT_TYPES = ['IN', 'OUT', 'ADJUSTMENT'] as const;

export class InventoryMovementDto {
  @ApiProperty() @IsUUID() productId: string;
  @ApiProperty({ enum: MOVEMENT_TYPES }) @IsIn(MOVEMENT_TYPES) type: (typeof MOVEMENT_TYPES)[number];
  @ApiProperty() @IsNumber() @IsPositive() quantity: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) reason?: string;
}

export class InventoryQueryDto {
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsIn(['true', 'false']) lowStock?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

@Injectable()
export class InventoryService {
  constructor(
    private prisma: PrismaService,
    private realtime: RealtimeGateway,
  ) {}

  async findByBranch(branchId: string, query: InventoryQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;

    const items = await this.prisma.inventory.findMany({
      where: {
        branchId,
        ...(query.search && { product: { name: { contains: query.search, mode: 'insensitive' } } }),
      },
      include: { product: true, movements: { take: 5, orderBy: { createdAt: 'desc' } } },
      orderBy: { updatedAt: 'desc' },
    });
    // Comparing two columns (quantity <= minimumStock) is not expressible in a
    // Prisma `where`, so the low-stock filter runs in memory. Fine for one
    // branch's stock list; a raw query would be the next step at scale.
    const filtered =
      query.lowStock === 'true' ? items.filter((i) => i.quantity <= i.minimumStock) : items;

    return {
      data: filtered.slice((page - 1) * limit, page * limit),
      meta: { page, limit, total: filtered.length, totalPages: Math.ceil(filtered.length / limit) || 1 },
    };
  }

  async addMovement(branchId: string, userId: string, data: InventoryMovementDto) {
    const branch = await this.prisma.branch.findUniqueOrThrow({ where: { id: branchId } });
    const product = await this.prisma.product.findFirst({
      where: { id: data.productId, restaurantId: branch.restaurantId, deletedAt: null },
    });
    if (!product) throw new NotFoundException('Product not found');

    const result = await this.prisma.$transaction(async (tx) => {
      const current = await tx.inventory.upsert({
        where: { branchId_productId: { branchId, productId: product.id } },
        create: { branchId, productId: product.id, quantity: 0, minimumStock: product.minimumStock },
        update: {},
      });
      // Lock the stock row so two movements cannot both read the old quantity.
      await tx.$queryRaw`SELECT id FROM "inventory" WHERE id = ${current.id} FOR UPDATE`;
      const inv = await tx.inventory.findUniqueOrThrow({ where: { id: current.id } });

      const newQuantity =
        data.type === 'IN'
          ? inv.quantity + data.quantity
          : data.type === 'OUT'
            ? Math.max(0, inv.quantity - data.quantity)
            : data.quantity;

      const inventory = await tx.inventory.update({
        where: { id: inv.id },
        data: { quantity: newQuantity },
        include: { product: true },
      });
      const movement = await tx.inventoryMovement.create({
        data: {
          inventoryId: inv.id,
          type: data.type,
          quantity: data.quantity,
          reason: data.reason,
          referenceType: 'MANUAL',
          createdBy: userId,
        },
      });
      const lowStock = newQuantity <= inventory.minimumStock;
      if (lowStock) {
        await tx.notification.create({
          data: {
            userId,
            type: 'LOW_STOCK',
            title: 'Low Stock Warning',
            message: `Product '${inventory.product.name}' is at ${newQuantity} units (min: ${inventory.minimumStock}).`,
          },
        });
      }
      return { inventory, movement, lowStock };
    });

    if (result.lowStock) this.realtime.emitLowStockWarning(branchId, result.inventory);
    return { inventory: result.inventory, movement: result.movement };
  }
}

@ApiTags('Inventory')
@TenantProtected()
@Controller()
export class InventoryController {
  constructor(private inventoryService: InventoryService) {}

  @ApiOperation({ summary: 'Get branch inventory' })
  @RequirePermissions('inventory.read')
  @Get('branches/:branchId/inventory')
  async findByBranch(@Param('branchId') branchId: string, @Query() query: InventoryQueryDto) {
    return this.inventoryService.findByBranch(branchId, query);
  }

  @ApiOperation({ summary: 'Register stock movement' })
  @RequirePermissions('inventory.create')
  @Post('branches/:branchId/inventory/movements')
  async addMovement(
    @Param('branchId') branchId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: InventoryMovementDto,
  ) {
    // Setting stock to an absolute number is a correction, not a delivery.
    if (body.type === 'ADJUSTMENT' && !user.permissions.includes('inventory.adjust')) {
      throw new ForbiddenException('Missing required permission: inventory.adjust');
    }
    const data = await this.inventoryService.addMovement(branchId, user.userId, body);
    return { data };
  }
}

@Module({
  controllers: [InventoryController],
  providers: [InventoryService],
  exports: [InventoryService],
})
export class InventoryModule {}
