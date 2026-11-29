import { ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import { randomUUID } from 'crypto';
import type { NextFunction, Response } from 'express';
import helmet from 'helmet';
import { BRAND } from '@dineflow/shared';
import type { AuthedRequest } from './common/types/auth.types';
import type { Env } from './config/env';

function requestId(req: AuthedRequest, res: Response, next: NextFunction): void {
  const incoming = req.headers['x-request-id'];
  const id = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  req.requestId = id;
  res.setHeader('x-request-id', id);
  next();
}

/** Shared by main.ts and the e2e tests so tests exercise the real pipeline. */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get(ConfigService<Env, true>);
  app.set('trust proxy', 1);
  app.use(requestId);
  app.use(helmet());
  app.use(compression());
  app.enableCors({
    origin: config.get('CORS_ORIGINS', { infer: true }).split(',').map((s) => s.trim()),
    credentials: false,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Session-Token', 'X-Request-Id'],
  });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
}

export function setupSwagger(app: NestExpressApplication): void {
  const config = app.get(ConfigService<Env, true>);
  if (config.get('SWAGGER_ENABLED', { infer: true }) !== 'true') return;
  const doc = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().setTitle(`${BRAND.name} API`).setVersion('1').addBearerAuth().build(),
  );
  SwaggerModule.setup('api/docs', app, doc);
}
