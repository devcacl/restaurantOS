import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

/** What every guard and handler reads from `request.user`. */
export interface AuthenticatedUser {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  /** The tenant this user works in. Null means the user has no restaurant yet. */
  restaurantId: string | null;
  roles: string[];
  permissions: string[];
}

const userWithRoles = {
  userRoles: {
    include: {
      role: { include: { rolePermissions: { include: { permission: true } } } },
    },
  },
} satisfies Prisma.UserInclude;

/**
 * Loads a user with roles and permissions and turns it into the request
 * context. Returns null for missing or inactive users. It never creates
 * users or assigns roles: access only comes from rows an owner created.
 */
export async function loadUserContext(
  prisma: PrismaService,
  where: Prisma.UserWhereInput,
): Promise<AuthenticatedUser | null> {
  const user = await prisma.user.findFirst({ where, include: userWithRoles });
  if (!user || user.status !== 'ACTIVE' || user.deletedAt) return null;

  return {
    userId: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    restaurantId: user.userRoles[0]?.restaurantId ?? null,
    roles: [...new Set(user.userRoles.map((ur) => ur.role.name))],
    permissions: [
      ...new Set(
        user.userRoles.flatMap((ur) => ur.role.rolePermissions.map((rp) => rp.permission.name)),
      ),
    ],
  };
}

/**
 * The only user fields an API response may embed (e.g. an order's waiter).
 * Including the whole user row would leak the password hash.
 */
export const PUBLIC_USER_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
} as const;
