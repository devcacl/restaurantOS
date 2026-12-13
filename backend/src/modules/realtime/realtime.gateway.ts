import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../../prisma/prisma.service';
import { loadUserContext } from '../auth/user-context';
import { allowedOrigins } from '../../common/config/cors';

/**
 * Pushes order and stock events to the POS and kitchen screens.
 * A socket must send a valid token (`io(url, { auth: { token } })`) and can
 * only join rooms of branches that belong to its own restaurant; otherwise
 * anyone could listen to every restaurant's orders.
 */
@WebSocketGateway({
  cors: { origin: allowedOrigins() },
  namespace: '/realtime',
})
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(RealtimeGateway.name);

  constructor(
    private jwtService: JwtService,
    private prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket) {
    try {
      const token = client.handshake.auth?.token as string | undefined;
      const payload = this.jwtService.verify<{ sub: string }>(token ?? '');
      const user = await loadUserContext(this.prisma, { id: payload.sub });
      if (!user?.restaurantId) throw new Error('no tenant');
      client.data.restaurantId = user.restaurantId;
    } catch {
      client.emit('error', { message: 'Unauthorized' });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.debug(`Socket disconnected: ${client.id}`);
  }

  @SubscribeMessage('join_branch')
  async handleJoinBranch(
    @MessageBody() data: { branchId?: string },
    @ConnectedSocket() client: Socket,
  ) {
    const branch = data?.branchId
      ? await this.prisma.branch.findFirst({
          where: { id: data.branchId, restaurantId: client.data.restaurantId },
          select: { id: true },
        })
      : null;
    if (!branch) return { status: 'error', message: 'Branch not found' };

    await client.join(`branch_${branch.id}`);
    return { status: 'joined', branchId: branch.id };
  }

  emitOrderUpdate(branchId: string, orderData: unknown) {
    this.server?.to(`branch_${branchId}`).emit('order_updated', orderData);
  }

  emitLowStockWarning(branchId: string, itemData: unknown) {
    this.server?.to(`branch_${branchId}`).emit('low_stock_alert', itemData);
  }
}
