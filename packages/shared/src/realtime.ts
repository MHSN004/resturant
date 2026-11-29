import type { OrderView, PaymentView, ServiceRequestView } from './api-types';
import type { SessionStatus } from './enums';

/** Socket.IO namespace served by the API. */
export const REALTIME_NAMESPACE = '/rt';

export const RealtimeEvent = {
  ORDER_CREATED: 'order.created',
  ORDER_UPDATED: 'order.updated',
  REQUEST_CREATED: 'request.created',
  REQUEST_UPDATED: 'request.updated',
  PAYMENT_UPDATED: 'payment.updated',
  SESSION_UPDATED: 'session.updated',
  MENU_ITEM_UPDATED: 'menu.item.updated',
} as const;
export type RealtimeEvent = (typeof RealtimeEvent)[keyof typeof RealtimeEvent];

export interface RealtimePayloads {
  'order.created': OrderView;
  'order.updated': OrderView;
  'request.created': ServiceRequestView;
  'request.updated': ServiceRequestView;
  'payment.updated': { sessionId: string; tableLabel: string; payment: PaymentView };
  'session.updated': { sessionId: string; tableId: string; status: SessionStatus };
  'menu.item.updated': { itemId: string; isAvailable: boolean };
}

/** Socket handshake `auth` field: staff send a JWT, customers send their session token. */
export type RealtimeAuth = { accessToken: string } | { sessionToken: string };

export const staffRoom = (restaurantId: string) => `restaurant:${restaurantId}`;
export const sessionRoom = (sessionId: string) => `session:${sessionId}`;
