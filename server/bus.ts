import type { S2C } from '../shared/protocol.ts';
/** Services push messages through here; the realtime hub plugs itself in at start-up. */
export const bus = {
  send: (_userId: string, _msg: S2C): void => {},
  broadcast: (_msg: S2C): void => {},
  isOnline: (_userId: string): boolean => false,
};
