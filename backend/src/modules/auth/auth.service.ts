import { Injectable, UnauthorizedException, ConflictException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { SupabaseService } from '../../common/supabase/supabase.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RegisterDto, LoginDto, UpdateProfileDto } from './dto/auth.dto';
import { AuthenticatedUser, loadUserContext } from './user-context';

// Compared against when the email does not exist, so a wrong email and a
// wrong password take the same time and return the same error.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private supabaseService: SupabaseService,
  ) {}

  /**
   * Self-service sign-up creates a NEW tenant: the user, their restaurant,
   * a main branch and the OWNER role, all in one transaction. A new account
   * never joins an existing restaurant; owners invite staff via /users.
   */
  async register(dto: RegisterDto) {
    const email = dto.email.toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) {
      throw new ConflictException('User with this email already exists');
    }

    const password = await bcrypt.hash(dto.password, 10);
    const ownerRole = await this.prisma.role.findUniqueOrThrow({ where: { name: 'OWNER' } });

    const userId = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          password,
          firstName: dto.firstName,
          lastName: dto.lastName,
          phone: dto.phone,
        },
      });
      const restaurant = await tx.restaurant.create({
        data: { name: dto.restaurantName?.trim() || `${dto.firstName}'s Restaurant` },
      });
      await tx.userRole.create({
        data: { userId: user.id, roleId: ownerRole.id, restaurantId: restaurant.id },
      });
      const branch = await tx.branch.create({
        data: { restaurantId: restaurant.id, name: 'Main Branch' },
      });
      await tx.branchUser.create({ data: { userId: user.id, branchId: branch.id } });
      return user.id;
    });

    return this.buildSession((await loadUserContext(this.prisma, { id: userId }))!);
  }

  /**
   * Email + password login. Tries Supabase Auth first when it is configured,
   * then the local bcrypt hash. Both paths only accept users that already
   * exist in our database, and both return the same error on failure.
   */
  async login(dto: LoginDto) {
    const email = dto.email.toLowerCase();
    const user =
      (await this.loginWithSupabase(email, dto.password)) ??
      (await this.loginWithLocalPassword(email, dto.password));

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }
    return this.buildSession(user);
  }

  private async loginWithSupabase(email: string, password: string) {
    if (!this.supabaseService.client) return null;

    const { data, error } = await this.supabaseService.client.auth
      .signInWithPassword({ email, password })
      .catch(() => ({ data: null, error: true }));
    const supabaseId = data?.user?.id;
    if (error || !supabaseId) return null;

    const user = await loadUserContext(this.prisma, {
      OR: [{ authUserRef: supabaseId }, { email }],
    });
    if (user) {
      // Link the Supabase identity the first time it is used.
      await this.prisma.user.updateMany({
        where: { id: user.userId, authUserRef: null },
        data: { authUserRef: supabaseId },
      });
    }
    return user;
  }

  private async loginWithLocalPassword(email: string, password: string) {
    const record = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, password: true },
    });
    const matches = await bcrypt.compare(password, record?.password ?? DUMMY_HASH);
    if (!record?.password || !matches) return null;
    return loadUserContext(this.prisma, { id: record.id });
  }

  private async buildSession(user: AuthenticatedUser) {
    const accessToken = this.jwtService.sign({ sub: user.userId, email: user.email });
    const profile = await this.prisma.user.findUnique({
      where: { id: user.userId },
      select: { avatarUrl: true },
    });
    return {
      accessToken,
      user: {
        id: user.userId,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        avatarUrl: profile?.avatarUrl ?? null,
        restaurantId: user.restaurantId,
        branchId: await this.defaultBranchId(user),
        roles: user.roles,
      },
    };
  }

  /** The user's assigned branch, or the first active branch of their restaurant. */
  private async defaultBranchId(user: AuthenticatedUser): Promise<string | null> {
    if (!user.restaurantId) return null;
    const assigned = await this.prisma.branchUser.findFirst({
      where: { userId: user.userId, branch: { restaurantId: user.restaurantId } },
    });
    if (assigned) return assigned.branchId;
    const branch = await this.prisma.branch.findFirst({
      where: { restaurantId: user.restaurantId, status: 'ACTIVE' },
      orderBy: { createdAt: 'asc' },
    });
    return branch?.id ?? null;
  }

  async getMe(userId: string) {
    const user = await loadUserContext(this.prisma, { id: userId });
    if (!user) throw new UnauthorizedException('User not found');

    const profile = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { phone: true, avatarUrl: true },
    });
    const restaurant = user.restaurantId
      ? await this.prisma.restaurant.findUnique({ where: { id: user.restaurantId } })
      : null;

    return {
      id: user.userId,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      phone: profile.phone,
      avatarUrl: profile.avatarUrl,
      roles: user.roles,
      permissions: user.permissions,
      restaurant,
      restaurantId: user.restaurantId,
      branchId: await this.defaultBranchId(user),
    };
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const user = await this.prisma.user.update({ where: { id: userId }, data: dto });
    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      phone: user.phone,
      avatarUrl: user.avatarUrl,
    };
  }
}
