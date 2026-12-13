import { Injectable, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SupabaseService } from '../supabase/supabase.service';
import { PrismaService } from '../../prisma/prisma.service';
import { loadUserContext } from '../../modules/auth/user-context';

/**
 * Accepts two kinds of bearer token:
 *  1. Our own JWT, issued by /auth/login (checked by JwtStrategy).
 *  2. A Supabase Auth access token, for users already linked to a row in
 *     our `users` table. Unknown Supabase users are rejected: signing up
 *     to Supabase must not give anyone access to a restaurant.
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(
    private supabaseService: SupabaseService,
    private prisma: PrismaService,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      return (await super.canActivate(context)) as boolean;
    } catch (ownTokenError) {
      const request = context.switchToHttp().getRequest();
      const header: string | undefined = request.headers.authorization;
      if (!header?.startsWith('Bearer ')) throw ownTokenError;

      const supabaseUser = await this.supabaseService.verifySupabaseToken(header.slice(7));
      if (!supabaseUser) throw ownTokenError;

      const user = await loadUserContext(this.prisma, { authUserRef: supabaseUser.id });
      if (!user) {
        throw new UnauthorizedException('Authentication token missing or invalid');
      }
      request.user = user;
      return true;
    }
  }

  handleRequest(err: any, user: any) {
    if (err || !user) {
      throw err || new UnauthorizedException('Authentication token missing or invalid');
    }
    return user;
  }
}
