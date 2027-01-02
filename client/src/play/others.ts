import type { FacePack } from '../../../shared/face.ts';
import { faceFor } from '../core/faces.ts';
import * as THREE from 'three';
import type { PlayerInfo, PlayerState, Pose, VehicleInfo, VehicleState, VrPose } from '../../../shared/protocol.ts';
import { Avatar, nameTag } from '../gfx/avatar.ts';
import { Car } from '../gfx/vehicle.ts';
import { store } from '../core/store.ts';

const DELAY = 160;
/** Short history of server positions, played back slightly late so movement stays smooth between updates. */
class Track {
  private l: { t: number; p: Pose }[] = [];
  push(t: number, p: Pose): void {
    const last = this.l.at(-1);
    if (last && Math.hypot(p[0] - last.p[0], p[2] - last.p[2]) > 12) this.l = [];
    else if (last && t - last.t > 300) this.l.push({ t: t - 100, p: last.p }); // it stood still in between
    this.l.push({ t, p }); if (this.l.length > 12) this.l.shift();
  }
  at(t: number): Pose {
    const l = this.l; let i = l.length - 1; while (i > 0 && l[i].t > t) i--;
    const a = l[i], b = l[i + 1]; if (!b || t <= a.t) return a.p;
    const k = Math.min(1, (t - a.t) / (b.t - a.t)), m = (x: number, y: number) => x + (y - x) * k, d = Math.atan2(Math.sin(b.p[3] - a.p[3]), Math.cos(b.p[3] - a.p[3]));
    return [m(a.p[0], b.p[0]), m(a.p[1], b.p[1]), m(a.p[2], b.p[2]), a.p[3] + d * k];
  }
}
interface Person { face?: FacePack; info: PlayerInfo; avatar: Avatar; tag: THREE.Sprite; track: Track; a: number; veh?: string; vr?: VrPose; speed: number }
export interface Ride { id: string; info: VehicleInfo; car: Car; track: Track; speed: number; x: number; z: number; yaw: number; driver?: string }

/** Everyone and everything the server says is nearby. */
export class Others {
  /** height of the road surface */ road = -0.12; group = new THREE.Group(); people = new Map<string, Person>(); rides = new Map<string, Ride>(); private lost = new Map<string, PlayerInfo>();
  clear(): void { for (const id of [...this.people.keys(), ...this.rides.keys()]) this.drop(id); }
  private drop(id: string): void { const p = this.people.get(id); if (p) { p.avatar.dispose(); p.tag.userData.dispose(); this.people.delete(id); } const r = this.rides.get(id); if (r) { r.car.dispose(); this.rides.delete(id); } }
  snap(now: number, players: PlayerState[], vehicles: VehicleState[], gone: string[]): void {
    for (const id of gone) this.drop(id);
    for (const s of vehicles) {
      let r = this.rides.get(s.id);
      if (s.info && r && JSON.stringify(r.info) !== JSON.stringify(s.info)) { this.drop(s.id); r = undefined; }
      if (!r) { if (!s.info) continue; r = { id: s.id, info: s.info, car: new Car(s.info), track: new Track(), speed: 0, x: s.p[0], z: s.p[2], yaw: s.p[3] }; this.group.add(r.car.group); this.rides.set(s.id, r); }
      r.track.push(now, s.p); r.speed = s.s; r.driver = s.drv;
    }
    for (const s of players) {
      let p = this.people.get(s.id);
      if (!p) { const info = s.info ?? this.lost.get(s.id); if (!info) continue; const avatar = new Avatar(); p = { info, avatar, tag: nameTag(info.name), track: new Track(), a: 0, speed: 0 }; avatar.group.add(p.tag); this.group.add(avatar.group); this.people.set(s.id, p); this.dress(p, info); }
      else if (s.info) this.dress(p, s.info);
      p.track.push(now, s.p); p.a = s.a; p.veh = s.veh; p.vr = s.vr;
    }
  }
  private dress(p: Person, i: PlayerInfo): void { const friend = !!store.social?.friends.some((f: { id: string }) => f.id === i.id); p.avatar.dress(i.appearance, i.outfit, false, i.face && p.info.face === i.face ? p.face : null); if (i.face) void faceFor(i.id, i.face).then((f) => { if (f && this.people.get(i.id) === p && p.info.face === i.face) { p.face = f; p.avatar.dress(p.info.appearance, p.info.outfit, false, f); } }); p.tag.userData.dispose(); p.tag.removeFromParent(); p.tag = nameTag(i.name, `Level ${i.level}${i.presence === 'busy' ? ', busy' : ''}${friend ? ', friend' : ''}`, friend ? '#ffc9e2' : '#ffffff'); p.tag.position.y = p.avatar.headHeight + 0.4; p.avatar.group.add(p.tag); p.info = i; this.lost.set(i.id, i); }
  update(dt: number, now: number, mine: string | null, me: THREE.Vector3): void {
    const t = now - DELAY;
    for (const r of this.rides.values()) {
      if (r.id === mine && r.driver) continue; // driven locally
      const q = r.track.at(t), steer = THREE.MathUtils.clamp(-Math.atan2(Math.sin(q[3] - r.yaw), Math.cos(q[3] - r.yaw)) / Math.max(dt, 0.01) * 0.6, -1, 1);
      r.x = q[0]; r.z = q[2]; r.yaw = q[3]; r.car.group.position.set(q[0], this.road, q[2]); r.car.group.rotation.y = q[3]; r.car.update(dt, r.speed, steer, r.speed < 0.3);
    }
    for (const p of this.people.values()) {
      const g = p.avatar.group, ride = p.veh ? this.rides.get(p.veh) : undefined;
      if (ride) { const e = ride.car.eye; g.position.set(e.x, e.y - 1.1, e.z + 0.05).applyAxisAngle(new THREE.Vector3(0, 1, 0), ride.yaw).add(ride.car.group.position); g.rotation.y = ride.yaw; g.visible = true; p.avatar.update(dt, { speed: 0, sit: true }); p.tag.position.y = 2.1; continue; }
      p.tag.position.y = p.avatar.headHeight + 0.4; const q = p.track.at(t), v = Math.hypot(q[0] - g.position.x, q[2] - g.position.z) / Math.max(dt, 0.001); p.speed += (Math.min(v, 7) - p.speed) * Math.min(1, dt * 9);
      g.position.set(q[0], q[1], q[2]); g.rotation.y = q[3]; const d = g.position.distanceTo(me); p.tag.visible = d < 28; p.avatar.update(dt, { speed: p.speed < 0.15 ? 0 : p.speed, air: p.a === 1, sit: p.a === 2, carry: p.a === 3, vr: p.vr });
    }
  }
}
