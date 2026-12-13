import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { Ctx, Perm, type AuthContext } from '../../common/auth-context.js';
import { parse, zHalalas, zUuid } from '../../common/validation.js';
import { CatalogService } from './catalog.service.js';

const name = z.string().trim().min(1).max(120);

const ProductSchema = z.object({
  categoryId: zUuid.nullable().optional(),
  nameAr: name,
  nameEn: z.string().trim().max(120).nullable().optional(),
  descriptionAr: z.string().trim().max(500).nullable().optional(),
  kind: z.enum(['SIMPLE', 'RECIPE', 'STOCKED', 'SERVICE']),
  price: zHalalas,
  cost: zHalalas.nullable().optional(),
  soldByWeight: z.boolean().optional(),
  sku: z.string().trim().max(60).nullable().optional(),
  barcode: z.string().trim().max(60).nullable().optional(),
  inventoryItemId: zUuid.nullable().optional(),
  durationMinutes: z.number().int().min(5).max(600).nullable().optional(),
  active: z.boolean().optional(),
  sort: z.number().int().min(0).max(100000).optional(),
  variants: z
    .array(z.object({ id: zUuid.optional(), nameAr: name, nameEn: z.string().max(120).nullable().optional(), priceDelta: z.number().int().min(-100_000_00).max(100_000_00), sku: z.string().max(60).nullable().optional(), barcode: z.string().max(60).nullable().optional(), active: z.boolean().optional() }))
    .max(50)
    .optional(),
  modifierGroupIds: z.array(zUuid).max(20).optional(),
});

const ConsumptionSchema = z
  .object({
    adds: z.array(z.object({ itemId: zUuid, quantity: z.number().positive().max(100000) })).max(20).optional(),
    replaces: z.array(z.object({ fromItemId: zUuid, toItemId: zUuid })).max(20).optional(),
  })
  .optional();

@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('categories')
  @Perm('catalog.view')
  categories(@Ctx() ctx: AuthContext) {
    return this.catalog.categories(ctx);
  }

  @Post('categories')
  @HttpCode(200)
  @Perm('catalog.manage')
  createCategory(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.catalog.saveCategory(ctx, null, parse(z.object({ nameAr: name, nameEn: z.string().max(120).nullable().optional(), sort: z.number().int().optional(), active: z.boolean().optional() }), body));
  }

  @Put('categories/:id')
  @Perm('catalog.manage')
  updateCategory(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.catalog.saveCategory(ctx, parse(zUuid, id), parse(z.object({ nameAr: name, nameEn: z.string().max(120).nullable().optional(), sort: z.number().int().optional(), active: z.boolean().optional() }), body));
  }

  @Get('products')
  @Perm('catalog.view')
  products(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    return this.catalog.products(ctx, parse(z.object({ search: z.string().trim().max(60).optional(), categoryId: zUuid.optional(), includeInactive: z.coerce.boolean().optional() }), q));
  }

  @Get('products/:id')
  @Perm('catalog.view')
  product(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.catalog.product(ctx, parse(zUuid, id));
  }

  @Post('products')
  @HttpCode(200)
  @Perm('catalog.manage')
  createProduct(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.catalog.saveProduct(ctx, null, parse(ProductSchema, body));
  }

  @Put('products/:id')
  @Perm('catalog.manage')
  updateProduct(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.catalog.saveProduct(ctx, parse(zUuid, id), parse(ProductSchema, body));
  }

  @Put('products/:id/branches/:branchId')
  @Perm('catalog.manage')
  branchAvailability(@Ctx() ctx: AuthContext, @Param('id') id: string, @Param('branchId') branchId: string, @Body() body: unknown) {
    return this.catalog.setBranchAvailability(ctx, parse(zUuid, id), parse(zUuid, branchId), parse(z.object({ available: z.boolean(), priceOverride: zHalalas.nullable().optional() }), body));
  }

  @Put('products/:id/recipe')
  @Perm('catalog.manage')
  recipe(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ variantId: zUuid.nullable().optional(), lines: z.array(z.object({ itemId: zUuid, quantity: z.number().positive().max(100000) })).max(40) }), body);
    return this.catalog.saveRecipe(ctx, parse(zUuid, id), b);
  }

  @Get('modifier-groups')
  @Perm('catalog.view')
  modifierGroups(@Ctx() ctx: AuthContext) {
    return this.catalog.modifierGroups(ctx);
  }

  @Post('modifier-groups')
  @HttpCode(200)
  @Perm('catalog.manage')
  createModifierGroup(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.catalog.saveModifierGroup(ctx, null, parse(this.groupSchema(), body));
  }

  @Put('modifier-groups/:id')
  @Perm('catalog.manage')
  updateModifierGroup(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.catalog.saveModifierGroup(ctx, parse(zUuid, id), parse(this.groupSchema(), body));
  }

  private groupSchema() {
    return z.object({
      nameAr: name,
      nameEn: z.string().max(120).nullable().optional(),
      minSelect: z.number().int().min(0).max(20),
      maxSelect: z.number().int().min(1).max(20),
      options: z.array(z.object({ id: zUuid.optional(), nameAr: name, nameEn: z.string().max(120).nullable().optional(), priceDelta: z.number().int().min(0).max(100_000_00), consumption: ConsumptionSchema, active: z.boolean().optional() })).max(40),
    });
  }

  @Get('inventory')
  @Perm('inventory.view')
  inventory(@Ctx() ctx: AuthContext, @Query('branchId') branchId?: string) {
    return this.catalog.inventoryItems(ctx, branchId ? parse(zUuid, branchId) : undefined);
  }

  @Post('inventory')
  @HttpCode(200)
  @Perm('inventory.manage')
  createItem(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.catalog.saveInventoryItem(ctx, null, parse(this.itemSchema(), body));
  }

  @Put('inventory/:id')
  @Perm('inventory.manage')
  updateItem(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.catalog.saveInventoryItem(ctx, parse(zUuid, id), parse(this.itemSchema(), body));
  }

  private itemSchema() {
    return z.object({
      nameAr: name,
      nameEn: z.string().max(120).nullable().optional(),
      unit: z.enum(['g', 'ml', 'pcs']),
      costPerUnit: z.number().min(0).max(100_000_00).nullable().optional(),
      minLevel: z.number().min(0).max(100_000_000).optional(),
      sku: z.string().max(60).nullable().optional(),
      active: z.boolean().optional(),
    });
  }

  @Get('inventory/:id/movements')
  @Perm('inventory.view')
  movements(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.catalog.movements(ctx, parse(zUuid, id));
  }

  @Post('inventory/adjustments')
  @HttpCode(200)
  @Perm('inventory.manage')
  adjust(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    const b = parse(
      z.object({
        id: zUuid,
        branchId: zUuid,
        itemId: zUuid,
        kind: z.enum(['OPENING', 'PURCHASE', 'ADJUSTMENT', 'COUNT', 'WASTE']),
        quantity: z.number().min(-100_000_000).max(100_000_000),
        unitCost: z.number().min(0).max(100_000_00).nullable().optional(),
        note: z.string().trim().max(200).nullable().optional(),
      }),
      body,
    );
    return this.catalog.adjustStock(ctx, b);
  }

  @Get('capacity')
  @Perm('inventory.view')
  capacity(@Ctx() ctx: AuthContext, @Query('branchId') branchId: string) {
    return this.catalog.capacity(ctx, parse(zUuid, branchId));
  }
}
