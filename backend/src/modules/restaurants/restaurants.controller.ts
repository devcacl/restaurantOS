import { Controller, Get, Patch, Param, Body } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';
import { RestaurantsService } from './restaurants.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { TenantProtected } from '../../common/decorators/tenant-protected.decorator';
import { TenantScope } from '../../common/decorators/tenant-scope.decorator';

/** Editable restaurant fields; status and deletedAt are not client-writable. */
export class UpdateRestaurantDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) logoUrl?: string;
}

/**
 * New restaurants are created by POST /auth/register (one tenant per
 * sign-up). Deleting a tenant is an operator task, not an API call.
 */
@ApiTags('Restaurants')
@TenantProtected()
@Controller('restaurants')
export class RestaurantsController {
  constructor(private restaurantsService: RestaurantsService) {}

  @ApiOperation({ summary: "List the caller's restaurants" })
  @Get()
  async findAll(@CurrentUser('userId') userId: string) {
    return this.restaurantsService.findAll(userId);
  }

  @ApiOperation({ summary: 'Get restaurant details with branches and categories' })
  @RequirePermissions('restaurants.read')
  @TenantScope('restaurant')
  @Get(':id')
  async findOne(@Param('id') id: string) {
    const data = await this.restaurantsService.findOne(id);
    return { data };
  }

  @ApiOperation({ summary: 'Update restaurant details' })
  @RequirePermissions('restaurants.update')
  @TenantScope('restaurant')
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: UpdateRestaurantDto) {
    const data = await this.restaurantsService.update(id, body);
    return { data };
  }
}
