import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiConsumes } from '@nestjs/swagger';
import { ProductsService, UploadedFileDto } from './products.service';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { TenantProtected } from '../../common/decorators/tenant-protected.decorator';
import { TenantScope } from '../../common/decorators/tenant-scope.decorator';
import {
  CreateCategoryDto,
  CreateProductDto,
  ProductsQueryDto,
  UpdateCategoryDto,
  UpdateProductDto,
} from './dto/products.dto';

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

@ApiTags('Products & Menu')
@TenantProtected()
@Controller()
export class ProductsController {
  constructor(private productsService: ProductsService) {}

  @ApiOperation({ summary: 'Get restaurant products with filters' })
  @RequirePermissions('products.read')
  @Get('restaurants/:restaurantId/products')
  async findAllByRestaurant(@Param('restaurantId') restaurantId: string, @Query() query: ProductsQueryDto) {
    return this.productsService.findAllByRestaurant(restaurantId, query);
  }

  @ApiOperation({ summary: 'Create product in restaurant' })
  @RequirePermissions('products.create')
  @Post('restaurants/:restaurantId/products')
  async create(@Param('restaurantId') restaurantId: string, @Body() body: CreateProductDto) {
    const data = await this.productsService.create(restaurantId, body);
    return { data };
  }

  @ApiOperation({ summary: 'Upload product image to Supabase Storage' })
  @ApiConsumes('multipart/form-data')
  @RequirePermissions('products.update')
  @TenantScope('product')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 2 * 1024 * 1024 },
      fileFilter: (_req, file, cb) =>
        IMAGE_TYPES.includes(file.mimetype)
          ? cb(null, true)
          : cb(new BadRequestException('Only JPEG, PNG or WebP images'), false),
    }),
  )
  @Post('products/:id/images')
  async uploadImage(@Param('id') id: string, @UploadedFile() file: UploadedFileDto) {
    const data = await this.productsService.addProductImage(id, file);
    return { data };
  }

  @ApiOperation({ summary: 'Delete product image' })
  @RequirePermissions('products.update')
  @Delete('products/:productId/images/:imageId')
  async deleteImage(@Param('productId') productId: string, @Param('imageId') imageId: string) {
    const data = await this.productsService.removeProductImage(productId, imageId);
    return { data };
  }

  @ApiOperation({ summary: 'Get single product details' })
  @RequirePermissions('products.read')
  @TenantScope('product')
  @Get('products/:id')
  async findOne(@Param('id') id: string) {
    const data = await this.productsService.findOne(id);
    return { data };
  }

  @ApiOperation({ summary: 'Update product details' })
  @RequirePermissions('products.update')
  @TenantScope('product')
  @Patch('products/:id')
  async update(@Param('id') id: string, @Body() body: UpdateProductDto) {
    const data = await this.productsService.update(id, body);
    return { data };
  }

  @ApiOperation({ summary: 'Soft delete product' })
  @RequirePermissions('products.delete')
  @TenantScope('product')
  @Delete('products/:id')
  async remove(@Param('id') id: string) {
    const data = await this.productsService.remove(id);
    return { data };
  }

  @ApiOperation({ summary: 'Get restaurant categories' })
  @RequirePermissions('categories.read')
  @Get('restaurants/:restaurantId/categories')
  async findAllCategories(@Param('restaurantId') restaurantId: string) {
    const data = await this.productsService.findAllCategories(restaurantId);
    return { data };
  }

  @ApiOperation({ summary: 'Create category in restaurant' })
  @RequirePermissions('categories.create')
  @Post('restaurants/:restaurantId/categories')
  async createCategory(@Param('restaurantId') restaurantId: string, @Body() body: CreateCategoryDto) {
    const data = await this.productsService.createCategory(restaurantId, body);
    return { data };
  }

  @ApiOperation({ summary: 'Update category details' })
  @RequirePermissions('categories.update')
  @TenantScope('category')
  @Patch('categories/:id')
  async updateCategory(@Param('id') id: string, @Body() body: UpdateCategoryDto) {
    const data = await this.productsService.updateCategory(id, body);
    return { data };
  }

  @ApiOperation({ summary: 'Delete category' })
  @RequirePermissions('categories.delete')
  @TenantScope('category')
  @Delete('categories/:id')
  async removeCategory(@Param('id') id: string) {
    const data = await this.productsService.removeCategory(id);
    return { data };
  }
}
