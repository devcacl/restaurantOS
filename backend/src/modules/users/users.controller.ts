import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { UsersService } from './users.service';
import { AuthenticatedUser } from '../auth/user-context';
import { CreateUserDto, UpdateUserDto } from './dto/users.dto';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { TenantProtected } from '../../common/decorators/tenant-protected.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Users & Staff')
@TenantProtected()
@RequirePermissions('users.manage')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  /** Only an owner can make someone else an owner. */
  private assertCanGrant(roleName: string | undefined, user: AuthenticatedUser) {
    if (roleName === 'OWNER' && !user.roles.includes('OWNER')) {
      throw new ForbiddenException('Only an owner can grant the OWNER role');
    }
  }

  @ApiOperation({ summary: 'List all staff members for the restaurant' })
  @Get()
  async findAll(@CurrentUser() user: AuthenticatedUser) {
    const data = await this.usersService.findAll(user.restaurantId);
    return { data };
  }

  @ApiOperation({ summary: 'Get details of a specific staff member' })
  @Get(':id')
  async findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    const data = await this.usersService.findOne(id, user.restaurantId);
    return { data };
  }

  @ApiOperation({ summary: 'Create a new staff member' })
  @Post()
  async create(@Body() dto: CreateUserDto, @CurrentUser() user: AuthenticatedUser) {
    this.assertCanGrant(dto.roleName, user);
    const data = await this.usersService.create(dto, user.restaurantId);
    return { data };
  }

  @ApiOperation({ summary: 'Update an existing staff member' })
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    this.assertCanGrant(dto.roleName, user);
    const data = await this.usersService.update(id, dto, user.restaurantId);
    return { data };
  }

  @ApiOperation({ summary: 'Delete a staff member' })
  @Delete(':id')
  async remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    const data = await this.usersService.remove(id, user.restaurantId, user.userId);
    return { data };
  }
}
