import {
  Injectable,
  NotFoundException,
  ConflictException,
  Module,
  Controller,
  Get,
  Post,
  Param,
  Body,
} from '@nestjs/common';
import { ApiTags, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsEmail,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { TenantProtected } from '../../common/decorators/tenant-protected.decorator';
import { TenantScope } from '../../common/decorators/tenant-scope.decorator';
import { roundMoney } from '../orders/orders.service';

export class CreateSupplierDto {
  @ApiProperty() @IsString() @MaxLength(120) name: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) taxId?: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) address?: string;
}

export class PurchaseItemInputDto {
  @ApiProperty() @IsUUID() productId: string;
  @ApiProperty() @IsNumber() @IsPositive() quantity: number;
  @ApiProperty() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) unitCost: number;
}

export class CreatePurchaseDto {
  @ApiProperty() @IsUUID() supplierId: string;

  @ApiProperty({ type: [PurchaseItemInputDto] })
  @ValidateNested({ each: true })
  @Type(() => PurchaseItemInputDto)
  @ArrayMinSize(1)
  items: PurchaseItemInputDto[];
}

@Injectable()
export class PurchasesService {
  constructor(private prisma: PrismaService) {}

  async findSuppliers(restaurantId: string) {
    const data = await this.prisma.supplier.findMany({ where: { restaurantId, deletedAt: null } });
    return { data };
  }

  async createSupplier(restaurantId: string, data: CreateSupplierDto) {
    return this.prisma.supplier.create({ data: { ...data, restaurantId } });
  }

  async findPurchases(branchId: string) {
    const data = await this.prisma.purchase.findMany({
      where: { branchId },
      include: { supplier: true, items: { include: { product: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return { data };
  }

  async createPurchase(branchId: string, userId: string, data: CreatePurchaseDto) {
    const branch = await this.prisma.branch.findUniqueOrThrow({ where: { id: branchId } });

    // Supplier and products must be this restaurant's own.
    const supplier = await this.prisma.supplier.findFirst({
      where: { id: data.supplierId, restaurantId: branch.restaurantId, deletedAt: null },
    });
    if (!supplier) throw new NotFoundException('Supplier not found');

    const productIds = [...new Set(data.items.map((i) => i.productId))];
    const found = await this.prisma.product.count({
      where: { id: { in: productIds }, restaurantId: branch.restaurantId, deletedAt: null },
    });
    if (found !== productIds.length) throw new NotFoundException('Product not found');

    const items = data.items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      unitCost: item.unitCost,
      subtotal: roundMoney(item.quantity * item.unitCost),
    }));
    const subtotal = roundMoney(items.reduce((sum, i) => sum + i.subtotal, 0));

    return this.prisma.purchase.create({
      data: {
        restaurantId: branch.restaurantId,
        branchId,
        supplierId: supplier.id,
        createdBy: userId,
        status: 'DRAFT',
        subtotal,
        total: subtotal,
        items: { create: items },
      },
      include: { items: true, supplier: true },
    });
  }

  /**
   * Marks a purchase as received and adds its items to stock, all or nothing.
   * The status flip is conditional (`status != RECEIVED`), so pressing
   * "receive" twice at once adds the stock only once.
   */
  async receivePurchase(id: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.purchase.updateMany({
        where: { id, status: { notIn: ['RECEIVED', 'CANCELLED'] } },
        data: { status: 'RECEIVED', receivedAt: new Date() },
      });
      if (count === 0) throw new ConflictException('Purchase already received or cancelled');

      const purchase = await tx.purchase.findUniqueOrThrow({ where: { id }, include: { items: true } });
      for (const item of purchase.items) {
        const inventory = await tx.inventory.upsert({
          where: { branchId_productId: { branchId: purchase.branchId, productId: item.productId } },
          create: { branchId: purchase.branchId, productId: item.productId, quantity: item.quantity },
          update: { quantity: { increment: item.quantity } },
        });
        await tx.inventoryMovement.create({
          data: {
            inventoryId: inventory.id,
            type: 'IN',
            quantity: item.quantity,
            reason: `Purchase Order #${purchase.id.slice(0, 8)}`,
            referenceType: 'PURCHASE',
            referenceId: purchase.id,
            createdBy: userId,
          },
        });
      }
      return purchase;
    });
  }
}

@ApiTags('Suppliers & Purchases')
@TenantProtected()
@Controller()
export class PurchasesController {
  constructor(private purchasesService: PurchasesService) {}

  @RequirePermissions('suppliers.read')
  @Get('restaurants/:restaurantId/suppliers')
  async getSuppliers(@Param('restaurantId') restaurantId: string) {
    return this.purchasesService.findSuppliers(restaurantId);
  }

  @RequirePermissions('suppliers.create')
  @Post('restaurants/:restaurantId/suppliers')
  async createSupplier(@Param('restaurantId') restaurantId: string, @Body() body: CreateSupplierDto) {
    const data = await this.purchasesService.createSupplier(restaurantId, body);
    return { data };
  }

  @RequirePermissions('purchases.read')
  @Get('branches/:branchId/purchases')
  async getPurchases(@Param('branchId') branchId: string) {
    return this.purchasesService.findPurchases(branchId);
  }

  @RequirePermissions('purchases.create')
  @Post('branches/:branchId/purchases')
  async createPurchase(
    @Param('branchId') branchId: string,
    @CurrentUser('userId') userId: string,
    @Body() body: CreatePurchaseDto,
  ) {
    const data = await this.purchasesService.createPurchase(branchId, userId, body);
    return { data };
  }

  @RequirePermissions('purchases.receive')
  @TenantScope('purchase')
  @Post('purchases/:id/receive')
  async receivePurchase(@Param('id') id: string, @CurrentUser('userId') userId: string) {
    const data = await this.purchasesService.receivePurchase(id, userId);
    return { data };
  }
}

@Module({
  controllers: [PurchasesController],
  providers: [PurchasesService],
  exports: [PurchasesService],
})
export class PurchasesModule {}
