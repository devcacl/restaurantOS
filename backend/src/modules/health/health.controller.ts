import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { PrismaService } from '../../prisma/prisma.service';

@ApiTags('Health')
@Controller()
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @ApiOperation({ summary: 'API root' })
  @Get()
  getRoot() {
    return { status: 'ok', service: 'RestaurantOS REST API', version: '1.0' };
  }

  /**
   * Used by Render and the Docker HEALTHCHECK. It checks the database too,
   * so a running process that cannot reach Postgres is reported as down
   * instead of "healthy".
   */
  @ApiOperation({ summary: 'Liveness and database check' })
  @Get('health')
  async getHealth() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException({ status: 'unhealthy', database: 'down' });
    }
    return { status: 'healthy', database: 'up', uptime: Math.round(process.uptime()) };
  }
}
