import type { Act } from '../gfx/interiors.ts';
export interface Waypoint { x: number; z: number; name: string }
/** What screens may ask the running game to do. Filled in by game.ts. */
export interface GameApi {
  zone: string; inVr: boolean; vrSupported: boolean; waypoint: Waypoint | null; editing: boolean;
  cityPose(): { x: number; z: number; yaw: number }; others(): { id: string; x: number; z: number; friend: boolean }[]; act(a: Act): void; setWaypoint(w: Waypoint | null): Promise<void>; enter(zone: string): void; startEditor(propertyId: string): Promise<void>; respawn(): void; enterVr(): Promise<void>; exitVr(): void; signOut(message?: string): Promise<void>; start(): Promise<void>; fps(): number;
}
export const game = { zone: '', inVr: false, vrSupported: false, waypoint: null, editing: false } as unknown as GameApi;
