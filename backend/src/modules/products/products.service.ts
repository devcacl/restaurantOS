import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SupabaseService } from '../../common/supabase/supabase.service';
import {
  CreateCategoryDto,
  CreateProductDto,
  ProductsQueryDto,
  UpdateCategoryDto,
  UpdateProductDto,
} from './dto/products.dto';

export interface UploadedFileDto {
  originalname?: string;
  buffer?: Buffer;
  mimetype?: string;
}

@Injectable()
export class ProductsService {
  constructor(
    private prisma: PrismaService,
    private supabaseService: SupabaseService,
  ) {}

  async findAllByRestaurant(
    restaurantId: string,
    query: ProductsQueryDto,
  ) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 50;
    const skip = (page - 1) * limit;

    const where: Prisma.ProductWhereInput = {
      restaurantId,
      deletedAt: null,
    };

    if (query.categoryId) where.categoryId = query.categoryId;
    if (query.status) where.status = query.status;
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { sku: { contains: query.search, mode: 'insensitive' } },
        { description: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: { category: true, images: true, inventories: true },
        skip,
        take: limit,
        orderBy: { name: 'asc' },
      }),
      this.prisma.product.count({ where }),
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
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: { category: true, images: true, inventories: true },
    });
    if (!product || product.deletedAt) throw new NotFoundException('Product not found');
    return product;
  }

  async create(restaurantId: string, data: CreateProductDto) {
    await this.assertCategory(restaurantId, data.categoryId);
    await this.assertSkuFree(restaurantId, data.sku);
    return this.prisma.product.create({
      data: { ...data, restaurantId, minimumStock: data.minimumStock ?? 5 },
    });
  }

  /** A product can only be filed under a category of its own restaurant. */
  private async assertCategory(restaurantId: string, categoryId: string) {
    const category = await this.prisma.category.findFirst({ where: { id: categoryId, restaurantId } });
    if (!category) throw new NotFoundException('Category not found');
  }

  private async assertSkuFree(restaurantId: string, sku: string, exceptId?: string) {
    const existing = await this.prisma.product.findFirst({
      where: { restaurantId, sku, deletedAt: null, ...(exceptId && { id: { not: exceptId } }) },
    });
    if (existing) throw new ConflictException(`SKU '${sku}' already exists in this restaurant`);
  }

  async addProductImage(productId: string, file: UploadedFileDto) {
    const product = await this.findOne(productId);
    if (!file?.buffer?.length) throw new BadRequestException('No image file provided');

    const imageUrl = await this.supabaseService.uploadProductImage(
      file.originalname || `image_${productId}.jpg`,
      file.buffer,
      file.mimetype || 'image/jpeg',
    );

    const imageCount = await this.prisma.productImage.count({ where: { productId } });

    return this.prisma.productImage.create({
      data: {
        productId: product.id,
        imageUrl,
        position: imageCount + 1,
      },
    });
  }

  async removeProductImage(productId: string, imageId: string) {
    // Scope the delete to the product, so an image id from another product
    // (or another restaurant) cannot be deleted through this route.
    const { count } = await this.prisma.productImage.deleteMany({ where: { id: imageId, productId } });
    if (count === 0) throw new NotFoundException('Image not found');
    return { id: imageId };
  }

  async update(id: string, data: UpdateProductDto) {
    const product = await this.findOne(id);
    if (data.categoryId) await this.assertCategory(product.restaurantId, data.categoryId);
    if (data.sku) await this.assertSkuFree(product.restaurantId, data.sku, id);
    return this.prisma.product.update({ where: { id }, data });
  }

  async remove(id: string) {
    await this.findOne(id);
    return this.prisma.product.update({
      where: { id },
      data: { deletedAt: new Date(), status: 'INACTIVE' },
    });
  }

  // ─── CATEGORIES ──────────────────────────────────────────────────────────

  async findAllCategories(restaurantId: string) {
    return this.prisma.category.findMany({
      where: { restaurantId },
      orderBy: { name: 'asc' },
    });
  }

  async createCategory(restaurantId: string, data: CreateCategoryDto) {
    return this.prisma.category.create({ data: { ...data, restaurantId } });
  }

  async updateCategory(id: string, data: UpdateCategoryDto) {
    return this.prisma.category.update({ where: { id }, data });
  }

  async removeCategory(id: string) {
    const existing = await this.prisma.category.findUnique({
      where: { id },
      include: { products: { where: { deletedAt: null } } },
    });
    if (!existing) throw new NotFoundException('Category not found');

    if (existing.products.length > 0) {
      throw new BadRequestException('Cannot delete category because it contains active products');
    }

    return this.prisma.category.delete({
      where: { id },
    });
  }
}
