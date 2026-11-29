import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import {
  REALTIME_NAMESPACE, sessionRoom, staffRoom, type RealtimeEvent, type RealtimePayloads,
} from '@dineflow/shared';
import type { Namespace, Socket } from 'socket.io';
import { TokenService } from '../auth/crypto.services';

/**
 * Socket.IO gateway. Clients authenticate in the handshake:
 *   staff:    { accessToken }  -> joined to restaurant:<id>
 *   customer: { sessionToken } -> joined to session:<id>
 * Clients never send business commands over the socket; all writes go through the REST API, which then broadcasts.
 * CORS is open because sockets carry no cookies — authority comes only from the signed token.
 */
@WebSocketGateway({ namespace: REALTIME_NAMESPACE, cors: { origin: true, credentials: false } })
export class RealtimeGateway implements OnGatewayConnection {
  private readonly logger = new Logger(RealtimeGateway.name);
  @WebSocketServer() server!: Namespace;

  constructor(private readonly tokens: TokenService) {}

  async handleConnection(client: Socket): Promise<void> {
    const auth = (client.handshake.auth ?? {}) as Record<string, unknown>;
    try {
      if (typeof auth.accessToken === 'string') {
        const p = await this.tokens.verifyAccessToken(auth.accessToken);
        if (p.typ !== 'access' || !p.rid) throw new Error('not a restaurant user');
        await client.join(staffRoom(p.rid));
        return;
      }
      if (typeof auth.sessionToken === 'string') {
        const p = await this.tokens.verifySessionToken(auth.sessionToken);
        if (p.typ !== 'session') throw new Error('bad session token');
        await client.join(sessionRoom(p.sid));
        return;
      }
      throw new Error('no credentials');
    } catch (e) {
      this.logger.debug(`socket rejected: ${e instanceof Error ? e.message : String(e)}`);
      client.emit('auth.error', { message: 'Unauthorized' });
      client.disconnect(true);
    }
  }
}

/** Fire-and-forget broadcasting. Call AFTER the transaction commits so clients never see uncommitted state. */
@Injectable()
export class RealtimeService {
  constructor(private readonly gateway: RealtimeGateway) {}

  toStaff<E extends RealtimeEvent>(restaurantId: string, event: E, payload: RealtimePayloads[E]): void {
    this.gateway.server?.to(staffRoom(restaurantId)).emit(event, payload);
  }

  toSession<E extends RealtimeEvent>(sessionId: string, event: E, payload: RealtimePayloads[E]): void {
    this.gateway.server?.to(sessionRoom(sessionId)).emit(event, payload);
  }

  /** Staff of the restaurant + the customers at that table. */
  toBoth<E extends RealtimeEvent>(restaurantId: string, sessionId: string, event: E, payload: RealtimePayloads[E]): void {
    this.gateway.server?.to([staffRoom(restaurantId), sessionRoom(sessionId)]).emit(event, payload);
  }
}

@Global()
@Module({ providers: [RealtimeGateway, RealtimeService], exports: [RealtimeService] })
export class RealtimeModule {}
