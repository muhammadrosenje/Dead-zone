import {
  limitToLast,
  onDisconnect,
  onValue,
  push,
  query,
  ref,
  remove,
  set,
  update,
} from 'firebase/database';
import * as THREE from 'three';
import { rtdb } from '../firebase/config';
import { cloneGltfScene, loadGltfAsset, MODEL_URLS } from '../game/assets';
import { CoopPlayerState, CoopRoomState, WeaponId, ZombieFSMState, ZombieType } from '../game/types';

export interface SyncedZombieSnapshot {
  id: string;
  type: ZombieType;
  state: ZombieFSMState;
  x: number;
  z: number;
  yaw: number;
  health: number;
  maxHealth: number;
}

export interface ShootEventPayload {
  senderId: string;
  weapon: WeaponId;
  ox: number;
  oy: number;
  oz: number;
  dx: number;
  dy: number;
  dz: number;
}

export interface CoopCallbacks {
  onRoomUpdate: (room: CoopRoomState) => void;
  onRoomError: (msg: string) => void;
  onMatchStarted: (room: CoopRoomState) => void;
  onRemotePlayerState: (player: Partial<CoopPlayerState> & { id: string }) => void;
  onRemoteShoot: (event: ShootEventPayload) => void;
  onZombieSync: (zombies: SyncedZombieSnapshot[], wave: number) => void;
  onZombieDamage: (zombieId: string, damage: number, shooterId: string) => void;
  onPickupSync: (pickups: Array<{ id: string; type: 'ammo' | 'health' | 'coin'; x: number; z: number; amount: number }>) => void;
  onPickupClaim: (pickupId: string) => void;
}

/**
 * Dual-transport Co-op Sync Client:
 * Uses Firebase Realtime Database when `databaseURL` is configured,
 * and falls back seamlessly to the Express WebSocket co-op server (/ws/coop).
 */
export class CoopSyncClient {
  private ws: WebSocket | null = null;
  private localPlayerId = '';
  private currentRoomCode: string | null = null;
  private callbacks: CoopCallbacks;
  private rtdbUnsubs: Array<() => void> = [];
  private isHost = false;

  constructor(callbacks: CoopCallbacks) {
    this.callbacks = callbacks;
  }

  public getTransport(): 'rtdb' | 'ws' {
    return rtdb ? 'rtdb' : 'ws';
  }

  public getLocalPlayerId(): string {
    return this.localPlayerId;
  }

  public getIsHost(): boolean {
    return this.isHost;
  }

  private ensureWebSocket(): Promise<WebSocket> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve(this.ws);
    }
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onerror = null;
      this.ws.onmessage = null;
      this.ws.onclose = null;
      try {
        this.ws.close();
      } catch {
        // Ignore close error
      }
      this.ws = null;
    }
    return new Promise((resolve, reject) => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws/coop`;
      const socket = new WebSocket(url);
      this.ws = socket;

      socket.onopen = () => resolve(socket);
      socket.onerror = () => reject(new Error('Could not connect to multiplayer server.'));
      socket.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
          const type = String(msg.type || '');
          if (type === 'room_joined') {
            this.localPlayerId = String(msg.playerId || '');
            const r = msg.room as Omit<CoopRoomState, 'transport'>;
            this.currentRoomCode = r.code;
            this.isHost = r.hostId === this.localPlayerId;
            this.callbacks.onRoomUpdate({ ...r, transport: 'ws' });
          } else if (type === 'room_state') {
            const r = msg.room as Omit<CoopRoomState, 'transport'>;
            this.isHost = r.hostId === this.localPlayerId;
            this.callbacks.onRoomUpdate({ ...r, transport: 'ws' });
          } else if (type === 'room_error') {
            this.callbacks.onRoomError(String(msg.message || 'Room error'));
          } else if (type === 'match_started') {
            const r = msg.room as Omit<CoopRoomState, 'transport'>;
            this.isHost = r.hostId === this.localPlayerId;
            this.callbacks.onMatchStarted({ ...r, transport: 'ws' });
          } else if (type === 'player_state') {
            this.callbacks.onRemotePlayerState({
              id: String(msg.playerId),
              x: Number(msg.x),
              y: Number(msg.y),
              z: Number(msg.z),
              yaw: Number(msg.yaw),
              weapon: msg.weapon as WeaponId,
              health: Number(msg.health),
              maxHealth: Number(msg.maxHealth),
              isDead: Boolean(msg.isDead),
              kills: Number(msg.kills),
            });
          } else if (type === 'shoot') {
            this.callbacks.onRemoteShoot({
              senderId: String(msg.senderId),
              weapon: msg.weapon as WeaponId,
              ox: Number(msg.ox),
              oy: Number(msg.oy),
              oz: Number(msg.oz),
              dx: Number(msg.dx),
              dy: Number(msg.dy),
              dz: Number(msg.dz),
            });
          } else if (type === 'zombie_sync') {
            this.callbacks.onZombieSync(
              (msg.zombies as SyncedZombieSnapshot[]) || [],
              Number(msg.wave || 1),
            );
          } else if (type === 'zombie_damage') {
            this.callbacks.onZombieDamage(
              String(msg.zombieId),
              Number(msg.damage),
              String(msg.senderId),
            );
          } else if (type === 'pickup_sync') {
            this.callbacks.onPickupSync(
              (msg.pickups as Array<{ id: string; type: 'ammo' | 'health' | 'coin'; x: number; z: number; amount: number }>) || [],
            );
          } else if (type === 'pickup_claim') {
            this.callbacks.onPickupClaim(String(msg.pickupId));
          }
        } catch {
          // Ignore malformed packet
        }
      };
    });
  }

  public async createRoom(playerId: string, name: string) {
    this.localPlayerId = playerId;
    if (rtdb) {
      const code = this.genCode();
      this.currentRoomCode = code;
      this.isHost = true;
      const roomRef = ref(rtdb, `rooms/${code}`);
      await set(roomRef, {
        code,
        hostId: playerId,
        started: false,
        wave: 1,
        players: {
          [playerId]: {
            id: playerId,
            name,
            x: 0,
            y: 0,
            z: 6,
            yaw: 0,
            weapon: 'pistol',
            health: 100,
            maxHealth: 100,
            isDead: false,
            kills: 0,
            color: '#f59e0b',
          },
        },
      });
      await onDisconnect(ref(rtdb, `rooms/${code}/players/${playerId}`)).remove();
      this.attachRtdbListeners(code);
      return;
    }

    const ws = await this.ensureWebSocket();
    ws.send(JSON.stringify({ type: 'create_room', playerId, name }));
  }

  public async joinRoom(code: string, playerId: string, name: string) {
    const cleanCode = code.trim().toUpperCase();
    this.localPlayerId = playerId;

    if (rtdb) {
      this.currentRoomCode = cleanCode;
      this.isHost = false;
      const pRef = ref(rtdb, `rooms/${cleanCode}/players/${playerId}`);
      await set(pRef, {
        id: playerId,
        name,
        x: 2,
        y: 0,
        z: 6,
        yaw: 0,
        weapon: 'pistol',
        health: 100,
        maxHealth: 100,
        isDead: false,
        kills: 0,
        color: '#38bdf8',
      });
      await onDisconnect(pRef).remove();
      this.attachRtdbListeners(cleanCode);
      return;
    }

    const ws = await this.ensureWebSocket();
    ws.send(JSON.stringify({ type: 'join_room', code: cleanCode, playerId, name }));
  }

  private attachRtdbListeners(code: string) {
    this.detachRtdbListeners();
    if (!rtdb) return;
    let startedSeen = false;
    const roomRef = ref(rtdb, `rooms/${code}`);
    const unsubRoom = onValue(roomRef, (snap) => {
      const val = snap.val() as {
        code: string;
        hostId: string;
        started: boolean;
        wave: number;
        players?: Record<string, CoopPlayerState>;
      } | null;
      if (!val) {
        this.callbacks.onRoomError('Room closed or not found.');
        return;
      }
      this.isHost = val.hostId === this.localPlayerId;
      const players = Object.values(val.players || {});
      const state: CoopRoomState = {
        code: val.code,
        hostId: val.hostId,
        started: Boolean(val.started),
        wave: Number(val.wave || 1),
        players,
        transport: 'rtdb',
      };
      this.callbacks.onRoomUpdate(state);
      if (state.started && !startedSeen) {
        startedSeen = true;
        this.callbacks.onMatchStarted(state);
      }
    });

    const zombiesRef = ref(rtdb, `rooms/${code}/zombies`);
    const unsubZombies = onValue(zombiesRef, (snap) => {
      if (this.isHost) return;
      const val = snap.val() as { wave?: number; list?: SyncedZombieSnapshot[] } | null;
      if (val && Array.isArray(val.list)) {
        this.callbacks.onZombieSync(val.list, Number(val.wave || 1));
      }
    });

    const eventsRef = query(ref(rtdb, `rooms/${code}/events`), limitToLast(1));
    const unsubEvents = onValue(eventsRef, (snap) => {
      const val = snap.val() as Record<string, Record<string, unknown>> | null;
      if (!val) return;
      const entries = Object.values(val);
      const latest = entries[entries.length - 1];
      if (!latest || latest.senderId === this.localPlayerId) return;
      if (latest.type === 'shoot') {
        this.callbacks.onRemoteShoot(latest as unknown as ShootEventPayload);
      } else if (latest.type === 'zombie_damage') {
        this.callbacks.onZombieDamage(
          String(latest.zombieId),
          Number(latest.damage),
          String(latest.senderId),
        );
      }
    });

    this.rtdbUnsubs.push(unsubRoom, unsubZombies, unsubEvents);
  }

  private detachRtdbListeners() {
    this.rtdbUnsubs.forEach((u) => u());
    this.rtdbUnsubs = [];
  }

  public startMatch() {
    if (rtdb && this.currentRoomCode) {
      void update(ref(rtdb, `rooms/${this.currentRoomCode}`), { started: true, wave: 1 });
      return;
    }
    this.sendWs({ type: 'start_match' });
  }

  public sendPlayerState(state: Omit<CoopPlayerState, 'id' | 'name' | 'color'>) {
    if (rtdb && this.currentRoomCode && this.localPlayerId) {
      void update(ref(rtdb, `rooms/${this.currentRoomCode}/players/${this.localPlayerId}`), state);
      return;
    }
    this.sendWs({ type: 'player_state', ...state });
  }

  public sendShoot(payload: Omit<ShootEventPayload, 'senderId'>) {
    if (rtdb && this.currentRoomCode) {
      void push(ref(rtdb, `rooms/${this.currentRoomCode}/events`), {
        type: 'shoot',
        senderId: this.localPlayerId,
        ...payload,
      });
      return;
    }
    this.sendWs({ type: 'shoot', ...payload });
  }

  public sendZombieSync(zombies: SyncedZombieSnapshot[], wave: number) {
    if (rtdb && this.currentRoomCode) {
      void set(ref(rtdb, `rooms/${this.currentRoomCode}/zombies`), { wave, list: zombies });
      return;
    }
    this.sendWs({ type: 'zombie_sync', zombies, wave });
  }

  public sendZombieDamage(zombieId: string, damage: number) {
    if (rtdb && this.currentRoomCode) {
      void push(ref(rtdb, `rooms/${this.currentRoomCode}/events`), {
        type: 'zombie_damage',
        senderId: this.localPlayerId,
        zombieId,
        damage,
      });
      return;
    }
    this.sendWs({ type: 'zombie_damage', zombieId, damage });
  }

  public sendPickupSync(
    pickups: Array<{ id: string; type: 'ammo' | 'health' | 'coin'; x: number; z: number; amount: number }>,
  ) {
    if (rtdb && this.currentRoomCode) {
      void set(ref(rtdb, `rooms/${this.currentRoomCode}/pickups`), pickups);
      return;
    }
    this.sendWs({ type: 'pickup_sync', pickups });
  }

  public sendPickupClaim(pickupId: string) {
    this.sendWs({ type: 'pickup_claim', pickupId });
  }

  public leaveRoom() {
    if (rtdb && this.currentRoomCode && this.localPlayerId) {
      void remove(ref(rtdb, `rooms/${this.currentRoomCode}/players/${this.localPlayerId}`));
    }
    this.detachRtdbListeners();
    this.sendWs({ type: 'leave_room' });
    this.currentRoomCode = null;
  }

  public dispose() {
    this.leaveRoom();
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onerror = null;
      this.ws.onmessage = null;
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
  }

  private sendWs(payload: Record<string, unknown>) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private genCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let s = '';
    for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }
}

/**
 * Realistic rigged 3D soldier avatar for remote co-op teammates.
 */
export class RemotePlayerAvatar {
  public readonly id: string;
  public readonly group = new THREE.Group();
  public readonly targetPos = new THREE.Vector3();
  public targetYaw = 0;
  public isDead = false;
  private readonly fallbackGroup = new THREE.Group();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private mixer: THREE.AnimationMixer | null = null;
  private actions: Record<string, THREE.AnimationAction> = {};
  private currentAnim = '';
  private disposed = false;

  constructor(id: string, colorHex: string, scene: THREE.Scene) {
    this.id = id;
    const suitMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colorHex),
      roughness: 0.68,
      metalness: 0.12,
    });
    const gearMat = new THREE.MeshStandardMaterial({
      color: 0x1c2026,
      roughness: 0.72,
      metalness: 0.35,
    });
    const beaconMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex),
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
    });
    this.materials.push(suitMat, gearMat, beaconMat);

    // Squad indicator ring at feet so allies read clearly in dim dusk fog
    const ringGeo = new THREE.RingGeometry(0.42, 0.52, 24);
    ringGeo.rotateX(-Math.PI / 2);
    this.geometries.push(ringGeo);
    const ring = new THREE.Mesh(ringGeo, beaconMat);
    ring.position.y = 0.03;
    this.group.add(ring);

    // Lightweight fallback while soldier.gltf finishes loading
    const legsGeo = new THREE.BoxGeometry(0.42, 0.78, 0.24);
    const torsoGeo = new THREE.BoxGeometry(0.5, 0.68, 0.28);
    const headGeo = new THREE.BoxGeometry(0.3, 0.32, 0.3);
    this.geometries.push(legsGeo, torsoGeo, headGeo);

    const legs = new THREE.Mesh(legsGeo, gearMat);
    legs.position.y = 0.39;
    const torso = new THREE.Mesh(torsoGeo, suitMat);
    torso.position.y = 1.12;
    const head = new THREE.Mesh(headGeo, suitMat);
    head.position.y = 1.66;
    this.fallbackGroup.add(legs, torso, head);
    this.group.add(this.fallbackGroup);

    scene.add(this.group);
    void this.mountSoldierModel(colorHex);
  }

  private async mountSoldierModel(colorHex: string) {
    try {
      const asset = await loadGltfAsset(MODEL_URLS.soldier);
      if (!asset || this.disposed) return;

      const cloned = cloneGltfScene(asset, true);
      cloned.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(cloned);
      const size = new THREE.Vector3();
      box.getSize(size);
      const scale = size.y > 0.05 ? 1.8 / size.y : 1;
      cloned.scale.setScalar(scale);
      cloned.position.set(0, -box.min.y * scale, 0);
      // Quaternius character faces +Z while player yaw=0 aims -Z
      cloned.rotation.y = Math.PI;

      const squadTint = new THREE.Color(colorHex);
      cloned.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.userData.canCastShadow = true;
          obj.castShadow = true;
          obj.receiveShadow = true;
          obj.frustumCulled = false;
          if (obj.material instanceof THREE.MeshStandardMaterial) {
            const mat = obj.material.clone();
            mat.color.lerp(squadTint, 0.22);
            this.materials.push(mat);
            obj.material = mat;
          }
        }
      });

      this.mixer = new THREE.AnimationMixer(cloned);
      for (const clip of asset.animations) {
        const act = this.mixer.clipAction(clip);
        if (clip.name === 'Death') {
          act.setLoop(THREE.LoopOnce, 1);
          act.clampWhenFinished = true;
        }
        this.actions[clip.name] = act;
      }

      this.fallbackGroup.visible = false;
      this.group.add(cloned);
      this.playAnim('Idle_Gun', 0.05);
    } catch (err) {
      console.warn('Failed to mount soldier GLTF, keeping fallback avatar:', err);
    }
  }

  private playAnim(name: string, fade = 0.15) {
    if (!this.actions[name]) {
      name = this.actions.Idle ? 'Idle' : Object.keys(this.actions)[0];
    }
    if (!name || !this.actions[name] || this.currentAnim === name) return;
    const next = this.actions[name];
    next.reset().fadeIn(fade).play();
    if (this.currentAnim && this.actions[this.currentAnim]) {
      this.actions[this.currentAnim].fadeOut(fade);
    }
    this.currentAnim = name;
  }

  public update(dt: number) {
    const moveDist = this.group.position.distanceTo(this.targetPos);
    this.group.position.lerp(this.targetPos, Math.min(1, dt * 14));
    this.group.rotation.y = this.targetYaw;

    if (this.mixer) {
      if (this.isDead) {
        this.playAnim('Death', 0.12);
      } else {
        const speed = dt > 0 ? moveDist / dt : 0;
        if (speed > 5.8) this.playAnim('Run_Gun', 0.14);
        else if (speed > 0.35) this.playAnim('Walk_Gun', 0.14);
        else this.playAnim('Idle_Gun', 0.18);
      }
      this.mixer.update(dt);
    } else {
      this.group.rotation.x = this.isDead ? -Math.PI / 2 : 0;
    }
  }

  public dispose(scene: THREE.Scene) {
    this.disposed = true;
    this.mixer?.stopAllAction();
    this.group.traverse((obj) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
        (obj as THREE.SkinnedMesh).skeleton?.dispose();
      }
    });
    scene.remove(this.group);
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
  }
}
