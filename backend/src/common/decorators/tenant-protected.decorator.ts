import { applyDecorators, UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { TenantGuard } from '../guards/tenant.guard';
import { PermissionsGuard } from '../guards/permissions.guard';

/**
 * The guard chain for every tenant route, in order:
 * who are you (JWT) -> is this your restaurant's data (tenant) -> may your role do this (permissions).
 */
export const TenantProtected = () =>
  applyDecorators(ApiBearerAuth(), UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard));
