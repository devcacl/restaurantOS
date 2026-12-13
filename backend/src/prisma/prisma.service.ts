import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import {
  PERMISSIONS,
  ROLES,
  ROLE_DESCRIPTIONS,
  ROLE_PERMISSIONS,
} from '../common/rbac/role-permissions';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit() {
    await this.$connect();
    if (process.env.SKIP_RBAC_SYNC !== 'true') {
      await this.syncRbac();
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * Makes sure every role, permission and role-permission link from
   * ROLE_PERMISSIONS exists. It only adds rows, so it is safe to run on
   * every boot. It never creates restaurants, branches or users: tenants
   * are created by /auth/register or by the seed script.
   */
  async syncRbac() {
    await this.role.createMany({
      data: ROLES.map((name) => ({ name, description: ROLE_DESCRIPTIONS[name] })),
      skipDuplicates: true,
    });
    await this.permission.createMany({
      data: PERMISSIONS.map((name) => ({ name, description: `Permission for ${name}` })),
      skipDuplicates: true,
    });

    const roles = await this.role.findMany({ where: { name: { in: [...ROLES] } } });
    const permissions = await this.permission.findMany({
      where: { name: { in: [...PERMISSIONS] } },
    });
    const permissionId = new Map(permissions.map((p) => [p.name, p.id]));

    const links = roles.flatMap((role) =>
      (ROLE_PERMISSIONS[role.name as keyof typeof ROLE_PERMISSIONS] ?? []).map((name) => ({
        roleId: role.id,
        permissionId: permissionId.get(name)!,
      })),
    );
    await this.rolePermission.createMany({ data: links, skipDuplicates: true });
    this.logger.log(`RBAC synced: ${roles.length} roles, ${links.length} role permissions`);
  }
}
