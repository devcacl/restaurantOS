import { INestApplication, ValidationPipe } from '@nestjs/common';
import { allowedOrigins } from './common/config/cors';

/**
 * Global HTTP setup shared by main.ts and the e2e tests, so the tests run
 * against the same prefix, CORS rules and validation as production.
 */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix('api/v1');

  // Only the frontends listed in CORS_ORIGINS may call the API from a browser.
  app.enableCors({
    origin: allowedOrigins(),
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
  });
  app.enableShutdownHooks();

  // whitelist drops any body field a DTO does not declare (e.g. a client-sent
  // `total` or `restaurantId`), so prices and tenancy always come from the server.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  return app;
}
