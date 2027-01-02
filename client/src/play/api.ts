import type { Geo } from '../../../shared/geo.ts';
import type { Act } from '../gfx/interiors.ts';
export interface Waypoint { x: number; z: number; name: string }
/** What screens may ask the running game to do. Filled in by game.ts. */
export interface GameApi {
  zone: string; inVr: boolean; vrSupported: boolean; waypoint: Waypoint | null; /** the player's own marker in a real-world area */ pin: Waypoint | null; /** the real-world area around the player, once it has loaded */ geo: Geo | null; editing: boolean;
  cityPose(): { x: number; z: number; yaw: number }; others(): { id: string; x: number; z: number; friend: boolean }[]; act(a: Act): void; setWaypoint(w: Waypoint | null): Promise<void>; enter(zone: string): void; startEditor(propertyId: string): Promise<void>; respawn(): void; travel(lat: number, lon: number, view?: boolean): void; enterVr(): Promise<void>; exitVr(): void; signOut(message?: string): Promise<void>; start(): Promise<void>; fps(): number;
  /** Takes a picture inside the game: the avatar from arm's length, or what the player sees. */ photo(kind: 'selfie' | 'view'): HTMLCanvasElement;
}
export const game = { zone: '', inVr: false, vrSupported: false, waypoint: null, pin: null, geo: null, editing: false } as unknown as GameApi;
