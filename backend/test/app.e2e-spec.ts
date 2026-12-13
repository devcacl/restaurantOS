/**
 * End-to-end tests against a real PostgreSQL database.
 *
 * They need DATABASE_URL pointing at an empty test database with the
 * migrations applied and the demo seed loaded:
 *   npx prisma migrate deploy && npm run prisma:seed && npm run test:e2e
 * CI does exactly that with a Postgres service container.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { io, Socket } from 'socket.io-client';
import { AddressInfo } from 'net';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/prisma/prisma.service';

const DEMO = {
  owner: { email: 'admin@restaurantos.com', password: 'admin123' },
  waiter: { email: 'waiter@restaurantos.com', password: 'waiter123' },
  cook: { email: 'cook@restaurantos.com', password: 'cook123' },
};

describe('RestaurantOS API (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;

  const login = async (creds: { email: string; password: string }) => {
    const res = await http.post('/api/v1/auth/login').send(creds).expect(200);
    return res.body.data as { accessToken: string; user: { restaurantId: string; branchId: string } };
  };
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  let owner: Awaited<ReturnType<typeof login>>;
  let waiter: Awaited<ReturnType<typeof login>>;
  let cook: Awaited<ReturnType<typeof login>>;
  let stranger: { accessToken: string };
  let productId: string;
  let productPrice: number;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication());
    await app.listen(0);
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());

    owner = await login(DEMO.owner);
    waiter = await login(DEMO.waiter);
    cook = await login(DEMO.cook);

    const email = `stranger-${Date.now()}@test.dev`;
    const res = await http
      .post('/api/v1/auth/register')
      .send({ email, password: 'stranger-pass', firstName: 'Eve', lastName: 'Other', restaurantName: 'Other Place' })
      .expect(201);
    stranger = res.body.data;

    const product = await prisma.product.findFirstOrThrow({
      where: { restaurantId: owner.user.restaurantId, status: 'AVAILABLE' },
    });
    productId = product.id;
    productPrice = product.price;
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('health', () => {
    it('reports the database as up', async () => {
      const res = await http.get('/api/v1/health').expect(200);
      expect(res.body.data ?? res.body).toMatchObject({ status: 'healthy', database: 'up' });
    });
  });

  describe('authentication', () => {
    it('rejects a wrong password without changing the real one', async () => {
      await http.post('/api/v1/auth/login').send({ ...DEMO.owner, password: 'wrong-password' }).expect(401);
      await login(DEMO.owner);
    });

    it('does not create an account for an unknown email', async () => {
      await http.post('/api/v1/auth/login').send({ email: 'nobody@test.dev', password: 'whatever1' }).expect(401);
      expect(await prisma.user.count({ where: { email: 'nobody@test.dev' } })).toBe(0);
    });

    it('rejects a missing or forged token', async () => {
      await http.get('/api/v1/auth/me').expect(401);
      await http.get('/api/v1/auth/me').set(auth('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.forged')).expect(401);
    });

    it('register gives the new user their own restaurant', async () => {
      const me = await http.get('/api/v1/auth/me').set(auth(stranger.accessToken)).expect(200);
      expect(me.body.data.restaurantId).toBeTruthy();
      expect(me.body.data.restaurantId).not.toBe(owner.user.restaurantId);
    });
  });

  describe('tenant isolation', () => {
    it("another restaurant's owner gets 404 for the demo restaurant", async () => {
      const t = auth(stranger.accessToken);
      const rid = owner.user.restaurantId;
      const bid = owner.user.branchId;
      await http.get(`/api/v1/restaurants/${rid}`).set(t).expect(404);
      await http.get(`/api/v1/restaurants/${rid}/products`).set(t).expect(404);
      await http.get(`/api/v1/restaurants/${rid}/dashboard`).set(t).expect(404);
      await http.get(`/api/v1/branches/${bid}/orders`).set(t).expect(404);
      await http.get(`/api/v1/products/${productId}`).set(t).expect(404);
      await http.patch(`/api/v1/restaurants/${rid}`).set(t).send({ name: 'pwned' }).expect(404);
    });

    it('cannot order the demo restaurant products into their own branch', async () => {
      const me = await http.get('/api/v1/auth/me').set(auth(stranger.accessToken)).expect(200);
      const theirBranch = me.body.data.branchId;
      await http
        .post(`/api/v1/branches/${theirBranch}/orders`)
        .set(auth(stranger.accessToken))
        .send({ items: [{ productId, quantity: 1 }] })
        .expect(404);
    });
  });

  describe('roles', () => {
    it('the owner sees real sales figures', async () => {
      const res = await http
        .get(`/api/v1/restaurants/${owner.user.restaurantId}/dashboard`)
        .set(auth(owner.accessToken))
        .expect(200);
      expect(res.body.data.completedOrders).toBeGreaterThan(0);
      expect(res.body.data.timeline.length).toBeGreaterThan(0);
      expect(res.body.data.topProducts.length).toBeGreaterThan(0);
    });

    it('a cook cannot see sales', async () => {
      await http.get(`/api/v1/restaurants/${owner.user.restaurantId}/dashboard`).set(auth(cook.accessToken)).expect(403);
    });

    it('a waiter cannot rename the restaurant', async () => {
      await http
        .patch(`/api/v1/restaurants/${owner.user.restaurantId}`)
        .set(auth(waiter.accessToken))
        .send({ name: 'x' })
        .expect(403);
    });
  });

  describe('order to payment', () => {
    let orderId: string;

    it('prices the order on the server, ignoring a client-sent total', async () => {
      const res = await http
        .post(`/api/v1/branches/${waiter.user.branchId}/orders`)
        .set(auth(waiter.accessToken))
        .send({ total: 1, items: [{ productId, quantity: 2, unitPrice: 1 }] })
        .expect(201);
      orderId = res.body.data.id;
      expect(res.body.data.total).toBe(productPrice * 2);
    });

    it('rejects a negative quantity', async () => {
      await http
        .post(`/api/v1/branches/${waiter.user.branchId}/orders`)
        .set(auth(waiter.accessToken))
        .send({ items: [{ productId, quantity: -1 }] })
        .expect(400);
    });

    it('follows the kitchen flow and refuses to skip steps', async () => {
      const t = auth(cook.accessToken);
      await http.patch(`/api/v1/orders/${orderId}/status`).set(t).send({ status: 'READY' }).expect(422);
      await http.patch(`/api/v1/orders/${orderId}/status`).set(t).send({ status: 'CONFIRMED' }).expect(200);
      await http.patch(`/api/v1/orders/${orderId}/status`).set(t).send({ status: 'CANCELLED' }).expect(403);
    });

    it('lists open orders for the kitchen without leaking user secrets', async () => {
      const res = await http
        .get(`/api/v1/branches/${cook.user.branchId}/orders?status=PENDING,CONFIRMED,PREPARING`)
        .set(auth(cook.accessToken))
        .expect(200);
      expect(res.body.data.some((o: any) => o.id === orderId)).toBe(true);
      expect(res.body.data.every((o: any) => ['PENDING', 'CONFIRMED', 'PREPARING'].includes(o.status))).toBe(true);
      expect(JSON.stringify(res.body)).not.toMatch(/password|authUserRef/);
    });

    it('a cook cannot take the payment', async () => {
      await http
        .post(`/api/v1/orders/${orderId}/payments`)
        .set(auth(cook.accessToken))
        .send({ amount: productPrice * 2, method: 'CASH' })
        .expect(403);
    });

    it('rejects an overpayment', async () => {
      await http
        .post(`/api/v1/orders/${orderId}/payments`)
        .set(auth(waiter.accessToken))
        .send({ amount: productPrice * 2 + 1, method: 'CASH' })
        .expect(400);
    });

    it('takes exactly one payment when five arrive at once', async () => {
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          http
            .post(`/api/v1/orders/${orderId}/payments`)
            .set(auth(waiter.accessToken))
            .send({ amount: productPrice * 2, method: 'CASH' }),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      const payments = await prisma.payment.findMany({ where: { orderId } });
      expect(payments).toHaveLength(1);
      const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
      expect(order.status).toBe('COMPLETED');
    });
  });

  describe('tables', () => {
    it('frees the table when its last two bills are paid at the same time', async () => {
      const branchId = waiter.user.branchId;
      const table = await prisma.table.findFirstOrThrow({
        where: { branchId, status: 'AVAILABLE' },
        orderBy: { number: 'desc' },
      });
      const open = async () =>
        (
          await http
            .post(`/api/v1/branches/${branchId}/orders`)
            .set(auth(waiter.accessToken))
            .send({ tableId: table.id, items: [{ productId, quantity: 1 }] })
            .expect(201)
        ).body.data as { id: string; total: number };
      const first = await open();
      const second = await open();

      // Only this table's bill comes back, not the branch's other open orders
      // (the demo seed always has one on another table).
      const bill = await http
        .get(`/api/v1/branches/${branchId}/orders?tableId=${table.id}&status=PENDING,CONFIRMED`)
        .set(auth(waiter.accessToken))
        .expect(200);
      expect(bill.body.data.map((o: any) => o.id).sort()).toEqual([first.id, second.id].sort());

      await Promise.all(
        [first, second].map((o) =>
          http
            .post(`/api/v1/orders/${o.id}/payments`)
            .set(auth(waiter.accessToken))
            .send({ amount: o.total, method: 'CASH' })
            .expect(201),
        ),
      );
      const after = await prisma.table.findUniqueOrThrow({ where: { id: table.id } });
      expect(after.status).toBe('AVAILABLE');
    });
  });

  describe('stock', () => {
    const stockOf = async () =>
      (
        await prisma.inventory.findUniqueOrThrow({
          where: { branchId_productId: { branchId: waiter.user.branchId, productId } },
        })
      ).quantity;

    it('a sale takes stock out and a cancel before cooking puts it back', async () => {
      // Earlier tests (and earlier runs against the same database) sell this
      // product, so start from a known level instead of whatever is left.
      await prisma.inventory.update({
        where: { branchId_productId: { branchId: waiter.user.branchId, productId } },
        data: { quantity: 20 },
      });
      const before = await stockOf();
      const res = await http
        .post(`/api/v1/branches/${waiter.user.branchId}/orders`)
        .set(auth(waiter.accessToken))
        .send({ items: [{ productId, quantity: 3 }] })
        .expect(201);
      expect(await stockOf()).toBe(before - 3);

      await http
        .patch(`/api/v1/orders/${res.body.data.id}/status`)
        .set(auth(owner.accessToken))
        .send({ status: 'CANCELLED' })
        .expect(200);
      expect(await stockOf()).toBe(before);
    });

    it('a cancel gives back only what the sale really took', async () => {
      const where = { branchId_productId: { branchId: waiter.user.branchId, productId } };
      await prisma.inventory.update({ where, data: { quantity: 1 } });
      const res = await http
        .post(`/api/v1/branches/${waiter.user.branchId}/orders`)
        .set(auth(waiter.accessToken))
        .send({ items: [{ productId, quantity: 5 }] })
        .expect(201);
      expect(await stockOf()).toBe(0);

      await http
        .patch(`/api/v1/orders/${res.body.data.id}/status`)
        .set(auth(owner.accessToken))
        .send({ status: 'CANCELLED' })
        .expect(200);
      expect(await stockOf()).toBe(1);
    });
  });

  describe('realtime', () => {
    const connect = (token?: string) =>
      new Promise<{ socket: Socket; connected: boolean }>((resolve) => {
        const { port } = app.getHttpServer().address() as AddressInfo;
        const socket = io(`http://127.0.0.1:${port}/realtime`, {
          auth: token ? { token } : {},
          transports: ['websocket'],
          reconnection: false,
        });
        socket.on('disconnect', () => resolve({ socket, connected: false }));
        socket.on('connect', () => setTimeout(() => resolve({ socket, connected: socket.connected }), 300));
      });

    it('drops a socket without a token', async () => {
      const { socket, connected } = await connect();
      expect(connected).toBe(false);
      socket.close();
    });

    it("joins its own branch but not another restaurant's", async () => {
      const { socket, connected } = await connect(stranger.accessToken);
      expect(connected).toBe(true);
      const reply = await socket.emitWithAck('join_branch', { branchId: owner.user.branchId });
      expect(reply.status).toBe('error');
      socket.close();
    });
  });
});
