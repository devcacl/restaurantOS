import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { UpdateRestaurantDto } from './restaurants.controller';

@Injectable()
export class RestaurantsService {
  constructor(private prisma: PrismaService) {}

  async findAll(userId: string) {
    const data = await this.prisma.restaurant.findMany({
      where: { deletedAt: null, userRoles: { some: { userId } } },
      orderBy: { createdAt: 'asc' },
    });
    return { data, meta: { page: 1, limit: data.length, total: data.length, totalPages: 1 } };
  }

  async findOne(id: string) {
    const restaurant = await this.prisma.restaurant.findFirst({
      where: { id, deletedAt: null },
      include: {
        branches: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' } },
        categories: { where: { deletedAt: null }, orderBy: { name: 'asc' } },
      },
    });
    if (!restaurant) throw new NotFoundException('Restaurant not found');
    return restaurant;
  }

  async update(id: string, data: UpdateRestaurantDto) {
    return this.prisma.restaurant.update({ where: { id }, data });
  }
}
