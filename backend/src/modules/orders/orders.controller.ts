import { Controller, Get, Post, Patch, Param, Body, Query, ForbiddenException } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { OrdersService } from './orders.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { TenantProtected } from '../../common/decorators/tenant-protected.decorator';
import { TenantScope } from '../../common/decorators/tenant-scope.decorator';
import { AuthenticatedUser } from '../auth/user-context';
import { CreateOrderDto, ListOrdersQueryDto, UpdateOrderStatusDto } from './dto/orders.dto';

@ApiTags('Orders & POS')
@TenantProtected()
@Controller()
export class OrdersController {
  constructor(private ordersService: OrdersService) {}

  @ApiOperation({ summary: 'Get branch orders with status filter' })
  @RequirePermissions('orders.read')
  @Get('branches/:branchId/orders')
  async findAllByBranch(@Param('branchId') branchId: string, @Query() query: ListOrdersQueryDto) {
    return this.ordersService.findAllByBranch(branchId, query);
  }

  @ApiOperation({ summary: 'Create a new order in POS' })
  @RequirePermissions('orders.create')
  @Post('branches/:branchId/orders')
  async create(
    @Param('branchId') branchId: string,
    @CurrentUser('userId') waiterId: string,
    @Body() body: CreateOrderDto,
  ) {
    const data = await this.ordersService.create(branchId, waiterId, body);
    return { data };
  }

  @ApiOperation({ summary: 'Get single order detail' })
  @RequirePermissions('orders.read')
  @TenantScope('order')
  @Get('orders/:id')
  async findOne(@Param('id') id: string) {
    const data = await this.ordersService.findOne(id);
    return { data };
  }

  @ApiOperation({ summary: 'Update order transition status' })
  @RequirePermissions('orders.update')
  @TenantScope('order')
  @Patch('orders/:id/status')
  async updateStatus(
    @Param('id') id: string,
    @Body() body: UpdateOrderStatusDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    // Cooks move orders through the kitchen but cannot cancel them.
    if (body.status === 'CANCELLED' && !user.permissions.includes('orders.cancel')) {
      throw new ForbiddenException('Missing required permission: orders.cancel');
    }
    const data = await this.ordersService.updateStatus(id, body.status);
    return { data };
  }
}
