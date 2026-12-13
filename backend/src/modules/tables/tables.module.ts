import {
  Injectable,
  ConflictException,
  Module,
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { TenantProtected } from '../../common/decorators/tenant-protected.decorator';
import { TenantScope } from '../../common/decorators/tenant-scope.decorator';

const TABLE_STATUSES = ['AVAILABLE', 'OCCUPIED', 'RESERVED', 'MAINTENANCE'] as const;

export class CreateTableDto {
  @ApiProperty() @IsInt() @Min(1) @Max(999) number: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(50) capacity?: number;
}

/** Only these fields can change; branchId and id are not writable. */
export class UpdateTableDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(999) number?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(50) capacity?: number;
  @ApiPropertyOptional({ enum: TABLE_STATUSES }) @IsOptional() @IsIn(TABLE_STATUSES)
  status?: (typeof TABLE_STATUSES)[number];
}

export class TablesQueryDto {
  @IsOptional() @IsIn(TABLE_STATUSES) status?: (typeof TABLE_STATUSES)[number];
}

@Injectable()
export class TablesService {
  constructor(private prisma: PrismaService) {}

  async findAllByBranch(branchId: string, status?: string) {
    const data = await this.prisma.table.findMany({
      where: { branchId, ...(status && { status }) },
      orderBy: { number: 'asc' },
    });
    return { data };
  }

  async create(branchId: string, data: CreateTableDto) {
    const existing = await this.prisma.table.findFirst({ where: { branchId, number: data.number } });
    if (existing) {
      throw new ConflictException(`Table number ${data.number} already exists in this branch`);
    }
    return this.prisma.table.create({
      data: { branchId, number: data.number, capacity: data.capacity ?? 4, status: 'AVAILABLE' },
    });
  }

  private openOrders(tableId: string) {
    return this.prisma.order.count({
      where: { tableId, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
    });
  }

  async update(id: string, data: UpdateTableDto) {
    // A table with an unpaid bill cannot be marked free by hand; paying or
    // cancelling its orders frees it.
    if (data.status === 'AVAILABLE' && (await this.openOrders(id)) > 0) {
      throw new ConflictException('Table has open orders: charge or cancel them first');
    }
    return this.prisma.table.update({ where: { id }, data });
  }

  async remove(id: string) {
    if ((await this.openOrders(id)) > 0) throw new ConflictException('Table has open orders');
    return this.prisma.table.delete({ where: { id } });
  }
}

@ApiTags('Tables & Floor Plan')
@TenantProtected()
@Controller()
export class TablesController {
  constructor(private tablesService: TablesService) {}

  @ApiOperation({ summary: 'Get branch dining tables' })
  @RequirePermissions('tables.read')
  @Get('branches/:branchId/tables')
  async findAll(@Param('branchId') branchId: string, @Query() query: TablesQueryDto) {
    return this.tablesService.findAllByBranch(branchId, query.status);
  }

  @ApiOperation({ summary: 'Create dining table' })
  @RequirePermissions('tables.manage')
  @Post('branches/:branchId/tables')
  async create(@Param('branchId') branchId: string, @Body() body: CreateTableDto) {
    const data = await this.tablesService.create(branchId, body);
    return { data };
  }

  @ApiOperation({ summary: 'Update table status or capacity' })
  @RequirePermissions('tables.manage')
  @TenantScope('table')
  @Patch('tables/:id')
  async update(@Param('id') id: string, @Body() body: UpdateTableDto) {
    const data = await this.tablesService.update(id, body);
    return { data };
  }

  @ApiOperation({ summary: 'Delete table' })
  @RequirePermissions('tables.manage')
  @TenantScope('table')
  @Delete('tables/:id')
  async remove(@Param('id') id: string) {
    const data = await this.tablesService.remove(id);
    return { data };
  }
}

@Module({
  controllers: [TablesController],
  providers: [TablesService],
  exports: [TablesService],
})
export class TablesModule {}
