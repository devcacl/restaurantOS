import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { getJwtSecret } from '../../common/config/jwt-secret';
import { AuthenticatedUser, loadUserContext } from './user-context';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: getJwtSecret(),
    });
  }

  /** Runs after the signature check. The token only proves who you are; roles come from the DB. */
  async validate(payload: { sub: string }): Promise<AuthenticatedUser> {
    const user = await loadUserContext(this.prisma, { id: payload.sub });
    if (!user) {
      throw new UnauthorizedException('User account inactive or missing');
    }
    return user;
  }
}
