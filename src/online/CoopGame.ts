import { LANDING_MS, poseFor, trailAlpha } from './motion';
import type { EnemySnapshot, PlayerInput, PlayerSnapshot, PropSnapshot, WorldSnapshot } from '../shared/protocol';
import { SIMULATION_HZ } from '../shared/protocol';
import { CHARACTERS, STAGES, type CharacterId, type MusicId } from '../shared/campaign';
import type { CoopClient } from './CoopClient';

type Axis = -1 | 0 | 1;
type Frame = {
  index: number;
  rect: { x: number; y: number; w: number; h: number };
  sourceSize?: { w: number; h: number };
  trimOffset?: { x: number; y: number };
  pivot: { x: number; y: number };
};
type Anim = { frames: number[]; durationsMs: number[]; loop: boolean };
type Atlas = { gait?: number[]; character: string; image?: string; atlasSize?: { w: number; h: number }; frames: Frame[]; animations: Record<string, Anim> };
type AtlasKey = CharacterId | 'roxy' | 'switch' | 'rivet' | 'crane' | 'bruno' | 'dock-master';
type EnemyAtlasKey = 'thug' | 'ripper' | 'heavy';
const JUMP_HEIGHT = 96;
/** World distance covered by one full walk cycle (two steps). */
const STRIDE_PX = 150;
type MovementKey = CharacterId | EnemyAtlasKey;
type MovementManifest = { atlases: Record<MovementKey, Atlas> };
type GameClient = Pick<CoopClient, 'slot' | 'sendInput' | 'addEventListener' | 'removeEventListener'> & { snapshot?: WorldSnapshot; activeScene?: string };

export type CoopAudioEvent = {
  sfx?: 'punch' | 'kick' | 'playerHit' | 'enemyKo' | 'bossWarning' | 'stageClear' | 'victory' | 'gameOver';
  music?: MusicId;
  stopMusic?: boolean;
};

export class CoopGame extends EventTarget {
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private running = false;
  private stopped = false;
  private latest?: WorldSnapshot;
  private previous?: WorldSnapshot;
  private latestAt = 0;
  private previousAt = 0;
  private keys = new Set<string>();
  private virtual = new Set<string>();
  private lastSent = '';
  private lastInputAt = 0;
  private images = new Map<string, HTMLImageElement>();
  private atlases = new Map<string, Atlas>();
  private motion = new Map<string, { state: string; since: number; landed: boolean; touchdown: number }>();
  private dust: Array<{ x: number; y: number; born: number; size: number }> = [];
  private gaits = new Map<string, { x: number; y: number; at: number; distance: number }>();
  private impacts = new Map<string, { health: number; until: number }>();
  private movementAtlases = new Map<MovementKey, Atlas>();
  private enemyAtlases = new Map<EnemyAtlasKey, Atlas>();
  private animationClocks = new Map<string, { state: string; elapsed: number; lastAt: number }>();
  private lastStage = 0;
  private lastPhase = '';
  private preloadPromise?: Promise<void>;
  private static readonly ASSET_VERSION = '1.7.0-stages-props';

  private readonly onClientMessage = (event: Event) => {
    const message = (event as CustomEvent).detail;
    if (message?.type !== 'snapshot') return;
    const receivedAt = performance.now();
    this.previous = this.latest;
    this.previousAt = this.latestAt || receivedAt - (1000 / 15);
    this.latest = message as WorldSnapshot;
    this.latestAt = receivedAt;
    this.observeSnapshot(this.latest, this.previous);
  };

  constructor(private readonly canvas: HTMLCanvasElement, private readonly client: GameClient) {
    super();
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D non disponibile');
    this.ctx = ctx;
    ctx.imageSmoothingEnabled = false;
    this.latest = client.snapshot;
    this.latestAt = performance.now();
    this.previousAt = this.latestAt - (1000 / 15);
    client.addEventListener('message', this.onClientMessage);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  preload(onProgress?: (loaded: number, total: number) => void) {
    if (!this.preloadPromise) this.preloadPromise = this.loadArt(onProgress);
    return this.preloadPromise;
  }

  resetPreload() { this.preloadPromise = undefined; }

  start() {
    if (this.running || this.stopped) return;
    if (this.latest && !this.lastStage) this.observeSnapshot(this.latest, undefined);
    this.running = true;
    this.loop();
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.keys.clear();
    this.virtual.clear();
    this.animationClocks.clear();
    this.client.removeEventListener('message', this.onClientMessage);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }

  setVirtualKey(code: string, down: boolean) {
    down ? this.virtual.add(code) : this.virtual.delete(code);
  }

  resetInput() {
    this.keys.clear();
    this.virtual.clear();
    this.lastSent = '';
  }

  get snapshot() { return this.latest; }

  private observeSnapshot(current: WorldSnapshot, previous?: WorldSnapshot) {
    if (!this.lastStage) {
      this.lastStage = current.stage;
      this.lastPhase = current.phase;
      const bossPresent = current.enemies.some(enemy => enemy.kind.startsWith('boss:'));
      this.emitAudio({ music: bossPresent ? STAGES[current.stage - 1].bossMusic : STAGES[current.stage - 1].music });
      if (current.phase === 'victory') {
        this.dispatchEvent(new CustomEvent('story', { detail: { kind: 'finale', stage: current.stage } }));
        this.emitAudio({ sfx: 'victory', stopMusic: true });
      } else if (current.phase === 'game-over') {
        this.emitAudio({ sfx: 'gameOver', stopMusic: true });
      } else if (!this.client.activeScene) {
        this.dispatchEvent(new CustomEvent('story', { detail: { kind: 'stage-intro', stage: current.stage } }));
      }
    } else if (current.stage !== this.lastStage) {
      const old = this.lastStage;
      this.lastStage = current.stage;
      this.dispatchEvent(new CustomEvent('story', { detail: { kind: 'stage-transition', from: old, stage: current.stage } }));
      this.emitAudio({ sfx: 'stageClear', music: STAGES[current.stage - 1].music });
    }

    if (current.phase !== this.lastPhase) {
      if (current.phase === 'victory') {
        this.dispatchEvent(new CustomEvent('story', { detail: { kind: 'finale', stage: current.stage } }));
        this.emitAudio({ sfx: 'victory', stopMusic: true });
      } else if (current.phase === 'game-over') {
        this.emitAudio({ sfx: 'gameOver', stopMusic: true });
      }
      this.lastPhase = current.phase;
    }

    if (!previous) return;
    const previousEnemies = new Map(previous.enemies.map(enemy => [enemy.id, enemy]));
    const currentEnemies = new Map(current.enemies.map(enemy => [enemy.id, enemy]));
    const previousPlayers = new Map(previous.players.map(player => [player.slot, player]));

    for (const enemy of current.enemies) {
      const old = previousEnemies.get(enemy.id);
      if (!old && enemy.kind.startsWith('boss:')) {
        this.emitAudio({ sfx: 'bossWarning', music: STAGES[current.stage - 1].bossMusic });
      } else if (old && enemy.health < old.health) {
        this.emitAudio({ sfx: 'punch' });
      }
    }

    for (const enemy of previous.enemies) {
      if (!currentEnemies.has(enemy.id)) {
        this.animationClocks.delete(`enemy:${enemy.id}`);
        if (enemy.health > 0) this.emitAudio({ sfx: 'enemyKo' });
      }
    }

    for (const player of current.players) {
      const old = previousPlayers.get(player.slot);
      if (old && player.health < old.health) this.emitAudio({ sfx: 'playerHit' });
      if (old && player.actionStartedTick !== old.actionStartedTick && (player.action === 'punch' || player.action === 'kick')) {
        this.emitAudio({ sfx: player.action });
      }
    }
  }

  private emitAudio(detail: CoopAudioEvent) {
    this.dispatchEvent(new CustomEvent<CoopAudioEvent>('audio', { detail }));
  }

  private async loadArt(onProgress?: (loaded: number, total: number) => void) {
    const legacy: Record<string, string> = {
      alex: '/assets/fighters/alex.svg', thug: '/assets/fighters/thug.svg', ripper: '/assets/fighters/ripper.svg',
      stage1: '/assets/stages/stage1-street.svg', stage2: '/assets/stages/coop-stage2-market.svg',
      stage3: '/assets/stages/coop-stage3-train.svg', stage4: '/assets/stages/coop-stage4-depot.svg',
      stage5: '/assets/stages/coop-stage5-harbor.svg', stage6: '/assets/stages/coop-stage6-cargo.svg',
    };
    const keys: AtlasKey[] = ['alex', 'matt', 'elisa', 'gaga', 'roxy', 'switch', 'rivet', 'crane', 'bruno', 'dock-master'];
    const enemyKeys: EnemyAtlasKey[] = ['thug', 'ripper', 'heavy'];
    const movementKeys: MovementKey[] = ['alex', 'matt', 'elisa', 'gaga', 'thug', 'ripper', 'heavy'];
    const total = Object.keys(legacy).length + keys.length * 2 + enemyKeys.length * 2 + 1 + movementKeys.length;
    let loaded = 0;
    const done = () => onProgress?.(++loaded, total);
    const versioned = (url: string) => `${url}?v=${CoopGame.ASSET_VERSION}`;
    await Promise.all(Object.entries(legacy).map(async ([key, url]) => {
      await this.loadImage(key, versioned(url)); done();
    }));
    await Promise.all(keys.map(async key => {
      const dir = ['roxy', 'switch', 'rivet', 'crane', 'bruno', 'dock-master'].includes(key) ? 'bosses' : 'coop';
      const jsonUrl = versioned(`/assets/fighters/${dir}/${key}.json`);
      const response = await fetch(jsonUrl, { cache: 'no-cache' });
      if (!response.ok) throw new Error(`Asset ${key}.json non disponibile (HTTP ${response.status})`);
      const atlas = await response.json() as Atlas;
      if (!atlas.frames?.length || !atlas.animations?.idle) throw new Error(`Atlas ${key} non valido`);
      this.atlases.set(key, atlas); done();
      await this.loadImage(key, versioned(`/assets/fighters/${dir}/${key}.png`));
      if (dir === 'coop') this.validateAtlasImage(key, atlas);
      done();
    }));

    await Promise.all(enemyKeys.map(async key => {
      const response = await fetch(versioned(`/assets/fighters/enemies/${key}.json`), { cache: 'no-cache' });
      if (!response.ok) throw new Error(`Asset nemico ${key}.json non disponibile (HTTP ${response.status})`);
      const atlas = await response.json() as Atlas;
      if (!atlas.frames?.length || !atlas.animations?.idle || !atlas.animations?.walk || !atlas.animations?.punch || !atlas.animations?.hurt) {
        throw new Error(`Atlas nemico ${key} non valido`);
      }
      this.enemyAtlases.set(key, atlas); done();
      await this.loadImage(`enemy:${key}`, versioned(`/assets/fighters/enemies/${key}.png`));
      this.validateAtlasImage(`enemy:${key}`, atlas);
      done();
    }));

    const movementUrl = versioned('/assets/fighters/movement/movement.json');
    const movementResponse = await fetch(movementUrl, { cache: 'no-cache' });
    if (!movementResponse.ok) throw new Error(`Asset movement.json non disponibile (HTTP ${movementResponse.status})`);
    const movement = await movementResponse.json() as MovementManifest;
    done();
    await Promise.all(movementKeys.map(async key => {
      const atlas = movement.atlases?.[key];
      if (!atlas?.frames?.length || !atlas.image || !atlas.animations?.walk || !atlas.animations?.jump) {
        throw new Error(`Atlas movimento ${key} non valido`);
      }
      if (atlas.frames.length !== 9 || atlas.animations.walk.frames.length !== 8 || atlas.animations.jump.frames.length !== 1) {
        throw new Error(`Atlas movimento ${key} deve avere 8 frame walk + 1 jump`);
      }
      this.movementAtlases.set(key, atlas);
      const imageKey = `movement:${key}`;
      await this.loadImage(imageKey, versioned(`/assets/fighters/movement/${atlas.image}`));
      this.validateAtlasImage(imageKey, atlas);
      done();
    }));
  }

  private validateAtlasImage(key: string, atlas: Atlas) {
    const image = this.images.get(key);
    if (!image?.naturalWidth || !image.naturalHeight) throw new Error(`Immagine ${key} non disponibile per validazione atlas`);
    if (atlas.atlasSize && (atlas.atlasSize.w !== image.naturalWidth || atlas.atlasSize.h !== image.naturalHeight)) {
      throw new Error(`Atlas ${key} non corrisponde al PNG: metadata ${atlas.atlasSize.w}x${atlas.atlasSize.h}, immagine ${image.naturalWidth}x${image.naturalHeight}`);
    }
    for (const frame of atlas.frames) {
      const { x, y, w, h } = frame.rect;
      if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > image.naturalWidth || y + h > image.naturalHeight) {
        throw new Error(`Frame ${key}#${frame.index} fuori dai limiti dell'immagine`);
      }
    }
    for (let i = 0; i < atlas.frames.length; i++) {
      for (let j = i + 1; j < atlas.frames.length; j++) {
        const a = atlas.frames[i].rect;
        const b = atlas.frames[j].rect;
        const overlapW = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
        const overlapH = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
        if (overlapW * overlapH > 0) throw new Error(`Frame ${key}#${i} sovrapposto a ${key}#${j}`);
      }
    }
  }

  private async loadImage(key: string, url: string) {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    try {
      await image.decode();
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('dimensioni immagine non valide');
      this.images.set(key, image);
    } catch (error) {
      throw new Error(`Immagine ${url} non caricabile: ${error instanceof Error ? error.message : 'decode fallito'}`);
    }
  }

  private onKeyDown = (event: KeyboardEvent) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyZ', 'KeyX'].includes(event.code)) event.preventDefault();
    this.keys.add(event.code);
  };

  private onKeyUp = (event: KeyboardEvent) => this.keys.delete(event.code);
  private down(code: string) { return this.keys.has(code) || this.virtual.has(code); }
  private axis(positive: string, negative: string): Axis {
    return this.down(positive) ? (this.down(negative) ? 0 : 1) : (this.down(negative) ? -1 : 0);
  }

  private input(): Omit<PlayerInput, 'seq' | 'clientTime'> {
    return {
      moveX: this.axis('ArrowRight', 'ArrowLeft'),
      moveY: this.axis('ArrowDown', 'ArrowUp'),
      punch: this.down('KeyZ'),
      kick: this.down('KeyX'),
      jump: this.down('Space'),
    };
  }

  private loop = () => {
    if (!this.running) return;
    const now = performance.now();
    const input = this.input();
    const signature = JSON.stringify(input);
    if (signature !== this.lastSent || now - this.lastInputAt >= 100) {
      try { this.client.sendInput(input); } catch {}
      this.lastSent = signature;
      this.lastInputAt = now;
    }
    this.render(now);
    this.raf = requestAnimationFrame(this.loop);
  };

  private render(now: number) {
    const { ctx, canvas } = this;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const snapshot = this.latest;
    if (!snapshot) {
      ctx.fillStyle = '#05070a';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 28px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('SINCRONIZZAZIONE...', canvas.width / 2, canvas.height / 2);
      return;
    }

    const observedInterval = this.latestAt - this.previousAt;
    const interpolationWindow = Math.max(45, Math.min(120, observedInterval > 0 ? observedInterval : 1000 / 15));
    const alpha = Math.min(1, (now - this.latestAt) / interpolationWindow);
    const previousPlayers = new Map(this.previous?.players.map(player => [player.slot, player]));
    const previousEnemies = new Map(this.previous?.enemies.map(enemy => [enemy.id, enemy]));
    const camera = this.previous
      ? this.previous.cameraX + (snapshot.cameraX - this.previous.cameraX) * alpha
      : snapshot.cameraX;

    this.drawBackground(snapshot.stage, camera);
    this.drawTelegraphs(snapshot, camera, now);
    this.drawHud(snapshot);
    this.drawDust(camera, now);

    const actors = [
      ...snapshot.players.map(player => ({ y: player.y, type: 'player' as const, data: player })),
      ...snapshot.enemies.map(enemy => ({ y: enemy.y, type: 'enemy' as const, data: enemy })),
      // Carried props are drawn just after their carrier.
      ...(snapshot.props ?? []).map(prop => ({ y: prop.y + (prop.state === 'held' ? 0.5 : 0), type: 'prop' as const, data: prop })),
    ].sort((a, b) => a.y - b.y);

    for (const actor of actors) {
      if (actor.type === 'player') {
        this.drawPlayer(actor.data, previousPlayers.get(actor.data.slot), alpha, camera, now, snapshot);
      } else if (actor.type === 'prop') {
        this.drawProp(actor.data, camera, alpha, snapshot);
      } else {
        this.drawEnemy(actor.data, previousEnemies.get(actor.data.id), alpha, camera, now, snapshot);
      }
    }

    if (snapshot.phase === 'paused') this.overlay('PAUSA');
    else if (snapshot.phase === 'victory') this.overlay('NEON CORNER È SALVA!');
    else if (snapshot.phase === 'game-over') this.overlay('GAME OVER');
  }

  private drawProp(prop: PropSnapshot, camera: number, alpha: number, snapshot: WorldSnapshot) {
    const before = this.previous?.props?.find(item => item.id === prop.id);
    const holder = prop.holder === undefined ? undefined : snapshot.players.find(player => player.slot === prop.holder);
    const holderBefore = this.previous?.players.find(player => player.slot === prop.holder);
    const from = holder ? holderBefore ?? holder : before ?? prop;
    const to = holder ?? prop;
    const x = from.x + (to.x - from.x) * alpha - camera;
    const y = from.y + (to.y - from.y) * alpha;
    if (x < -80 || x > this.canvas.width + 80) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    if (prop.state === 'broken') {
      ctx.fillStyle = prop.kind === 'crate' ? '#9a6a3a' : '#7b8791';
      for (let i = 0; i < 9; i++) {
        const angle = i * 2.4;
        ctx.save();
        ctx.translate(Math.cos(angle) * (20 + i * 5), -12 + Math.sin(angle) * 16);
        ctx.rotate(angle);
        ctx.fillRect(-14, -3, 28, 7);
        ctx.restore();
      }
      ctx.restore();
      return;
    }
    if (prop.state !== 'held') {
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      ctx.beginPath(); ctx.ellipse(0, 2, 34, 9, 0, 0, Math.PI * 2); ctx.fill();
    }
    const lift = prop.state === 'held' ? 148 : prop.state === 'thrown' ? prop.z * 90 : 0;
    ctx.translate(0, -lift - 29);
    if (prop.state === 'thrown') ctx.rotate(Math.sign(x - (from.x - camera) || 1) * (snapshot.tick * 0.5));
    ctx.lineWidth = 4;
    if (prop.kind === 'crate') {
      ctx.fillStyle = '#a8713c'; ctx.strokeStyle = '#3d2614';
      ctx.fillRect(-30, -29, 60, 58); ctx.strokeRect(-30, -29, 60, 58);
      ctx.strokeStyle = '#6d4523'; ctx.lineWidth = 7;
      ctx.strokeRect(-22, -21, 44, 42);
      ctx.beginPath(); ctx.moveTo(-22, -21); ctx.lineTo(22, 21); ctx.stroke();
    } else {
      ctx.fillStyle = '#b5402f'; ctx.strokeStyle = '#3a120c';
      ctx.beginPath();
      ctx.moveTo(-23, -29);
      ctx.quadraticCurveTo(-32, 0, -23, 29);
      ctx.lineTo(23, 29);
      ctx.quadraticCurveTo(32, 0, 23, -29);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#c9d0d4';
      ctx.fillRect(-27, -17, 54, 6); ctx.fillRect(-27, 12, 54, 6);
      ctx.fillStyle = 'rgba(255,255,255,.25)';
      ctx.fillRect(-15, -26, 7, 52);
    }
    ctx.restore();
    const me = snapshot.players.find(player => player.slot === this.client.slot);
    if (prop.state === 'idle' && me && Math.abs(me.x - prop.x) <= 74 && Math.abs(me.y - prop.y) <= 36) {
      ctx.save();
      ctx.font = 'bold 13px system-ui'; ctx.textAlign = 'center';
      ctx.fillStyle = '#fff3a0'; ctx.strokeStyle = '#111'; ctx.lineWidth = 4;
      ctx.strokeText('PUNCH: PRENDI', x, y - 74);
      ctx.fillText('PUNCH: PRENDI', x, y - 74);
      ctx.restore();
    }
  }

  private drawBackground(stage: number, camera: number) {
    const { ctx, canvas } = this;
    const image = this.images.get(`stage${stage}`);
    if (image?.complete && image.naturalWidth) {
      const scale = canvas.height / image.naturalHeight;
      const width = image.naturalWidth * scale;
      // This artwork contains the playable ground plane, so it must track the world camera 1:1.
      // Applying parallax here made the player look as if they accelerated and then slowed down
      // once the camera started following, while enemies appeared unnaturally fast.
      for (let x = -(camera % width); x < canvas.width; x += width) ctx.drawImage(image, x, 0, width, canvas.height);
      ctx.fillStyle = 'rgba(5,8,18,.18)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return;
    }
    const colors = ['#11172a', '#24131d', '#101827', '#241b18', '#071820', '#09121b'];
    ctx.fillStyle = colors[stage - 1] || '#101820';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#202b38';
    ctx.fillRect(0, 430, canvas.width, 290);
  }

  private drawTelegraphs(snapshot: WorldSnapshot, camera: number, now: number) {
    const ctx = this.ctx;
    const pulse = 0.38 + 0.22 * Math.sin(now / 80);
    for (const enemy of snapshot.enemies) {
      if (!enemy.state.startsWith('telegraph-')) continue;
      const x = enemy.x - camera;
      const y = enemy.y;
      const move = enemy.state.slice(10);
      ctx.save();
      ctx.lineWidth = 5;
      ctx.setLineDash([14, 10]);
      ctx.strokeStyle = `rgba(255,215,55,${0.7 + pulse})`;
      ctx.fillStyle = `rgba(255,70,55,${0.12 + pulse * 0.12})`;
      if (move === 'slam') {
        ctx.beginPath(); ctx.ellipse(x, y, 155, 105, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        this.warning('SLAM!', x, y - 125);
      } else if (move === 'sweep') {
        ctx.fillRect(x - 230, y - 78, 460, 156); ctx.strokeRect(x - 230, y - 78, 460, 156);
        ctx.fillStyle = 'rgba(70,230,150,.25)'; ctx.fillRect(x - 58, y - 78, 116, 156);
        ctx.setLineDash([]); ctx.strokeStyle = 'rgba(120,255,190,.9)'; ctx.strokeRect(x - 58, y - 78, 116, 156);
        this.warning('SWEEP!  ZONA VERDE = SICURA', x, y - 105);
      } else if (move === 'dash') {
        ctx.beginPath(); ctx.moveTo(x - 190, y); ctx.lineTo(x + 190, y); ctx.stroke(); this.warning('DASH!', x, y - 100);
      } else if (move === 'combo') {
        ctx.beginPath(); ctx.arc(x, y, 100, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); this.warning('COMBO!', x, y - 115);
      }
      ctx.restore();
    }
  }

  private warning(text: string, x: number, y: number) {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = 'bold 18px system-ui';
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#111';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = '#ffe55c';
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  private drawHud(snapshot: WorldSnapshot) {
    const { ctx, canvas } = this;
    const stage = STAGES[snapshot.stage - 1];
    ctx.fillStyle = 'rgba(4,7,12,.78)'; ctx.fillRect(0, 0, canvas.width, 82);
    ctx.fillStyle = '#7ed8ff'; ctx.font = 'bold 21px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(`${stage.title} — ${stage.subtitle}`, canvas.width / 2, 28);
    ctx.fillStyle = '#b8c7dc'; ctx.font = '13px system-ui';
    ctx.fillText(`STAGE ${snapshot.stage} · ${stage.boss.toUpperCase()} · TICK ${snapshot.tick}`, canvas.width / 2, 49);
    snapshot.players.filter(player => player.connected).forEach((player, index) => {
      const left = index === 0 ? 20 : canvas.width - 300;
      ctx.fillStyle = '#fff'; ctx.font = 'bold 15px system-ui'; ctx.textAlign = 'left';
      ctx.fillText(`P${player.slot + 1} ${player.character ? CHARACTERS[player.character].name : player.nickname}  C:${player.continues}`, left, 24);
      ctx.fillStyle = '#111'; ctx.fillRect(left, 36, 280, 14);
      ctx.fillStyle = player.slot === this.client.slot ? '#ffd83d' : '#55d68b';
      ctx.fillRect(left + 2, 38, 276 * Math.max(0, player.health / player.maxHealth), 10);
    });
    const boss = snapshot.enemies.find(enemy => enemy.kind.startsWith('boss:'));
    if (boss) {
      ctx.fillStyle = '#fff'; ctx.font = 'bold 14px system-ui'; ctx.textAlign = 'center';
      ctx.fillText(boss.kind.slice(5).toUpperCase(), canvas.width / 2, 67);
      ctx.fillStyle = '#111'; ctx.fillRect(canvas.width / 2 - 170, 72, 340, 8);
      ctx.fillStyle = '#d23a49'; ctx.fillRect(canvas.width / 2 - 168, 74, 336 * (boss.health / boss.maxHealth), 4);
    }
  }

  private drawPlayer(player: PlayerSnapshot, previous: PlayerSnapshot | undefined, alpha: number, camera: number, now: number, snapshot: WorldSnapshot) {
    const xw = previous ? previous.x + (player.x - previous.x) * alpha : player.x;
    const y = previous ? previous.y + (player.y - previous.y) * alpha : player.y;
    const z = previous ? previous.z + (player.z - previous.z) * alpha : player.z;
    const x = xw - camera;
    const own = player.slot === this.client.slot;
    const key = player.character ?? 'alex';
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.save();
    ctx.scale(1 - z * 0.35, 1 - z * 0.35);
    this.shadow();
    ctx.restore();
    ctx.strokeStyle = own ? '#fff3a0' : '#b7ffd0'; ctx.lineWidth = own ? 3 : 2;
    ctx.beginPath(); ctx.ellipse(0, 4, 42, 12, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.translate(0, -z * JUMP_HEIGHT);
    const hit = this.impact(`player:${player.slot}`, player.health, now);
    ctx.save();
    if (hit) ctx.filter = 'brightness(2.1)';
    ctx.scale(player.facing, 1);
    const trail = this.animate(`player:${player.slot}`, player.state, player.action, player.actionStartedTick, player.slot, true, xw, y, now, snapshot);
    const movementDrawn = player.state === 'jump'
      ? this.drawJump(key, player.actionStartedTick, now, snapshot)
      : player.state === 'walk' && this.drawMovementAtlas(key, 'walk', `player:${player.slot}`, now, 1.35, snapshot, xw, y);
    if (!movementDrawn && !this.drawAtlas(key, player.state, player.action, player.actionStartedTick, now, 1.35, snapshot)) {
      this.drawLegacy('alex', player.state, player.action, player.actionStartedTick, now, snapshot);
    }
    if (trail) this.swing(player.action, trail);
    ctx.restore();
    if (hit) this.spark(0, -92);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 14px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(`${own ? '▶ ' : ''}${CHARACTERS[key].name}`, 0, -168);
    ctx.restore();
  }

  private drawEnemy(enemy: EnemySnapshot, previous: EnemySnapshot | undefined, alpha: number, camera: number, now: number, snapshot: WorldSnapshot) {
    const xw = previous ? previous.x + (enemy.x - previous.x) * alpha : enemy.x;
    const y = previous ? previous.y + (enemy.y - previous.y) * alpha : enemy.y;
    const x = xw - camera;
    const bossName = enemy.kind.startsWith('boss:') ? enemy.kind.slice(5).toLowerCase().replace(/\s+/g, '-') : '';
    const ctx = this.ctx;
    // Bruno and Dock Master borrow the heavy art, so they are drawn bigger to read as bosses.
    const bigBoss = bossName === 'bruno' || bossName === 'dock-master';
    const bossScale = bossName === 'bruno' ? 1.55 : bossName === 'dock-master' ? 1.7 : 1.4;
    const barY = bigBoss ? -129 * bossScale - 14 : -166;
    ctx.save();
    ctx.translate(x, y);
    this.shadow();
    if (enemy.state === 'windup') this.warning('!', 0, barY - 26);
    const struck = this.impact(`enemy:${enemy.id}`, enemy.health, now);
    ctx.save();
    if (struck) {
      ctx.translate(Math.sin(now / 12) * 4, 0);
      ctx.filter = 'brightness(2.1)';
    }
    ctx.scale(enemy.facing, 1);
    if (enemy.health <= 0) ctx.globalAlpha = 0.35 + 0.35 * Math.abs(Math.sin(now / 45));
    const trail = this.animate(`enemy:${enemy.id}`, enemy.state, enemy.action, enemy.actionStartedTick, enemy.id, !!bossName && !bigBoss, xw, y, now, snapshot);
    let imported = !!bossName &&
      this.drawAtlas(bossName, enemy.state, enemy.action, enemy.actionStartedTick, now, bossScale, snapshot);
    if (!enemy.kind.startsWith('boss:')) {
      const enemyKey: EnemyAtlasKey = enemy.kind === 'ripper' ? 'ripper' : enemy.kind === 'heavy' ? 'heavy' : 'thug';
      const walking = enemy.state === 'walk' || enemy.state.startsWith('entering');
      // Enemy art is taller than hero art: scale mooks down so eye levels (and hits) line up.
      const size = enemyKey === 'heavy' ? 1.35 : 1.2;
      imported = (walking && this.drawMovementAtlas(enemyKey, 'walk', `enemy:${enemy.id}`, now, size, snapshot, xw, y))
        || this.drawEnemyAtlas(enemyKey, enemy.state, enemy.action, enemy.actionStartedTick, now, size, snapshot);
    }
    if (!imported) {
      const key = enemy.kind === 'ripper' ? 'ripper' : 'thug';
      this.drawLegacy(key, enemy.state, enemy.action, enemy.actionStartedTick, now, snapshot);
    }
    if (trail) this.swing(enemy.action, trail);
    ctx.restore();
    if (struck) this.spark(-enemy.facing * -8, -92);
    ctx.fillStyle = '#111'; ctx.fillRect(-35, barY, 70, 7);
    ctx.fillStyle = enemy.kind.startsWith('boss:') ? '#e33' : '#f07878';
    ctx.fillRect(-34, barY + 1, 68 * Math.max(0, enemy.health / enemy.maxHealth), 5);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 12px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(enemy.kind.startsWith('boss:') ? enemy.kind.slice(5).toUpperCase() : enemy.kind.toUpperCase(), 0, barY - 8);
    ctx.restore();
  }

  /** True for a short moment after health drops: drives flash and hit spark. */
  private impact(key: string, health: number, now: number) {
    const last = this.impacts.get(key);
    const until = last && health < last.health ? now + 120 : last?.until ?? 0;
    this.impacts.set(key, { health, until });
    return now < until;
  }

  private spark(x: number, y: number) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = '#fff3a0';
    ctx.strokeStyle = '#ff7a2f';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const radius = i % 2 ? 9 : 26;
      const angle = (i / 16) * Math.PI * 2;
      ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /** Applies the procedural pose to the current transform; returns the swing trail strength. */
  private animate(key: string, state: string, action: string, startedTick: number, seed: number, lying: boolean, worldX: number, worldY: number, now: number, snapshot: WorldSnapshot) {
    const interpolation = snapshot.phase === 'paused' ? 0 : Math.max(0, now - this.latestAt);
    const ms = Math.max(0, snapshot.tick - startedTick) * (1000 / SIMULATION_HZ) + interpolation;
    const idleClock = state === 'idle' ? now : ms;
    const previous = this.motion.get(key);
    const changed = previous?.state !== state;
    const track = changed ? { state, since: now, landed: false, touchdown: previous?.state === 'jump' ? now : 0 } : previous!;
    if (changed && previous?.state === 'jump') this.puff(worldX, worldY, now, 1);
    if ((state === 'down' || state === 'ko') && !track.landed && ms >= LANDING_MS) {
      track.landed = true;
      this.puff(worldX, worldY, now, 1.5);
    }
    if (state === 'walk' && now - track.since > 260) {
      track.since = now;
      this.puff(worldX, worldY, now, 0.45);
    }
    this.motion.set(key, track);
    const landing = now - track.touchdown < 140;
    const pose = landing ? poseFor('land', action, now - track.touchdown, seed, lying) : poseFor(state, action, idleClock, seed, lying);
    this.ctx.translate(pose.dx, pose.dy);
    this.ctx.rotate(pose.rot);
    this.ctx.scale(pose.sx, pose.sy);
    return trailAlpha(state, action, ms);
  }

  private swing(action: string, strength: number) {
    const ctx = this.ctx;
    const kick = action === 'kick';
    ctx.save();
    ctx.globalAlpha = strength * 0.75;
    ctx.strokeStyle = '#fff6c8';
    ctx.lineCap = 'round';
    ctx.lineWidth = kick ? 9 : 6;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      if (kick) ctx.arc(8, -86, 58 + i * 11, -0.9 + i * 0.12, 0.35 - i * 0.1);
      else {
        ctx.moveTo(26 + i * 8, -104 + i * 11);
        ctx.lineTo(78 - i * 6, -104 + i * 11);
      }
      ctx.stroke();
      ctx.lineWidth *= 0.6;
    }
    ctx.restore();
  }

  private puff(x: number, y: number, born: number, size: number) {
    this.dust.push({ x, y, born, size });
  }

  private drawDust(camera: number, now: number) {
    const ctx = this.ctx;
    this.dust = this.dust.filter(d => now - d.born < 380);
    for (const d of this.dust) {
      const t = (now - d.born) / 380;
      ctx.fillStyle = `rgba(205,195,180,${0.45 * (1 - t)})`;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(d.x - camera + side * (14 + 34 * t) * d.size, d.y + 6 - 10 * t, (6 + 10 * t) * d.size, (4 + 6 * t) * d.size, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private shadow() {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,.42)';
    ctx.beginPath(); ctx.ellipse(0, 8, 34, 10, 0, 0, Math.PI * 2); ctx.fill();
  }

  private drawLegacy(key: string, state: string, action: string, actionStartedTick: number, now: number, snapshot: WorldSnapshot) {
    const image = this.images.get(key);
    if (!image?.complete || !image.naturalWidth) return false;
    const frameWidth = image.naturalWidth >= 1024 ? image.naturalWidth / 8 : 128;
    const frameHeight = image.naturalHeight || 128;
    const tickElapsed = Math.max(0, snapshot.tick - actionStartedTick) * (1000 / SIMULATION_HZ);
    const interpolationElapsed = snapshot.phase === 'paused' ? 0 : Math.max(0, now - this.latestAt);
    const elapsed = tickElapsed + interpolationElapsed;
    const frame = this.legacyFrame(state, action, elapsed);
    this.ctx.drawImage(image, frame * frameWidth, 0, frameWidth, frameHeight, -64, -154, 128, 160);
    return true;
  }

  private legacyFrame(state: string, action: string, elapsed: number) {
    if (state === 'ko' || state === 'down') return 6;
    if (state === 'getup') return 7;
    if (state === 'hurt' || state === 'recover') return 5;
    if (state.startsWith('telegraph-')) return 4;
    if (state.startsWith('special-')) return Math.floor(elapsed / 90) % 2 ? 3 : 2;
    if (action === 'kick') return 4;
    if (action === 'punch' || state === 'attack') return elapsed < 90 ? 2 : 3;
    if (state === 'walk' || state.startsWith('entering')) return Math.floor(elapsed / 130) % 2;
    return 0;
  }

  private movementElapsed(clockKey: string, state: string, now: number, paused: boolean) {
    const current = this.animationClocks.get(clockKey);
    if (!current || current.state !== state) {
      this.animationClocks.set(clockKey, { state, elapsed: 0, lastAt: now });
      return 0;
    }
    const delta = Math.max(0, Math.min(100, now - current.lastAt));
    current.lastAt = now;
    if (!paused) current.elapsed += delta;
    return current.elapsed;
  }

  private drawMovementFrame(key: MovementKey, frameIndex: number, scale: number) {
    const atlas = this.movementAtlases.get(key);
    const image = this.images.get(`movement:${key}`);
    if (!atlas || !image?.complete || !image.naturalWidth) return false;
    const frame = atlas.frames[frameIndex] ?? atlas.frames[0];
    if (!frame) return false;

    // New movement sheets use a 418x418 logical cell for every pose. Draw the trimmed
    // opaque region back into that logical cell so the fighter keeps a stable baseline,
    // scale and center while the eight walk in-betweens cycle.
    const source = frame.sourceSize ?? { w: frame.rect.w, h: frame.rect.h };
    const trim = frame.trimOffset ?? { x: 0, y: 0 };
    // Match the walk cycle to the fighter's combat idle height, so nobody grows or shrinks when moving.
    const combat = this.atlases.get(key) ?? this.enemyAtlases.get(key as EnemyAtlasKey);
    const walkHeight = atlas.frames[0]?.rect.h ?? source.h;
    const logicalHeight = combat?.frames[0] ? combat.frames[0].rect.h * (source.h / walkHeight) : 112;
    const logicalScale = (logicalHeight / source.h) * scale;
    const width = frame.rect.w * logicalScale;
    const height = frame.rect.h * logicalScale;
    const x = (-source.w * this.clamp01(frame.pivot.x) + trim.x) * logicalScale;
    const y = (-source.h * this.clamp01(frame.pivot.y) + trim.y) * logicalScale;

    this.ctx.drawImage(
      image,
      frame.rect.x, frame.rect.y, frame.rect.w, frame.rect.h,
      x, y, width, height,
    );
    return true;
  }

  private drawMovementAtlas(key: MovementKey, animationName: 'walk' | 'jump', clockKey: string, now: number, scale: number, snapshot: WorldSnapshot, worldX = 0, worldY = 0) {
    const atlas = this.movementAtlases.get(key);
    if (!atlas) return false;
    if (animationName === 'walk') return this.drawGait(key, atlas, clockKey, now, scale, worldX, worldY);
    const animation = atlas.animations[animationName];
    if (!animation) return false;
    // Movement animation uses a renderer-local monotonic clock. Network snapshot jitter must
    // never speed up or slow down the walk cycle.
    const rawElapsed = this.movementElapsed(clockKey, animationName, now, snapshot.phase === 'paused');
    const total = animation.durationsMs.reduce((sum, value) => sum + value, 0) || 1;
    const elapsed = animation.loop ? rawElapsed % total : Math.min(rawElapsed, total - 1);
    let accumulator = 0;
    let frameIndex = animation.frames[animation.frames.length - 1] ?? 0;
    for (let index = 0; index < animation.frames.length; index++) {
      accumulator += animation.durationsMs[index] ?? 100;
      if (elapsed < accumulator) {
        frameIndex = animation.frames[index];
        break;
      }
    }
    return this.drawMovementFrame(key, frameIndex, scale);
  }

  private drawJump(key: MovementKey, startedTick: number, now: number, snapshot: WorldSnapshot) {
    const atlas = this.movementAtlases.get(key);
    if (!atlas) return false;
    const interpolation = snapshot.phase === 'paused' ? 0 : Math.max(0, now - this.latestAt);
    const ms = Math.max(0, snapshot.tick - startedTick) * (1000 / SIMULATION_HZ) + interpolation;
    const gait = atlas.gait ?? [0, 1, 2, 3, 4, 5, 6, 7];
    // Stretched stride leaving and meeting the ground, tucked at the top.
    const frame = ms < 160 ? gait[0] : ms < 520 ? 8 : gait[4];
    const tilt = ms < 160 ? -0.1 : ms < 520 ? 0.06 : 0.1;
    this.ctx.save();
    this.ctx.rotate(tilt);
    const drawn = this.drawMovementFrame(key, frame, 1.35);
    this.ctx.restore();
    return drawn;
  }

  private drawGait(key: MovementKey, atlas: Atlas, clockKey: string, now: number, scale: number, worldX: number, worldY: number) {
    let step = this.gaits.get(clockKey);
    // A gap in drawing means the fighter stopped or did something else: start a fresh stride.
    if (!step || now - step.at > 120) step = { x: worldX, y: worldY, at: now, distance: 0 };
    step.distance += Math.min(20, Math.hypot(worldX - step.x, worldY - step.y));
    step.x = worldX; step.y = worldY; step.at = now;
    this.gaits.set(clockKey, step);
    const order = atlas.gait ?? atlas.animations.walk?.frames ?? [0];
    const phase = (step.distance / STRIDE_PX) % 1;
    const lift = (1 - Math.cos(phase * Math.PI * 4)) / 2;
    this.ctx.save();
    this.ctx.translate(0, -5 * lift);
    this.ctx.rotate(0.03 - 0.02 * lift);
    const drawn = this.drawMovementFrame(key, order[Math.floor(phase * order.length)] ?? 0, scale);
    this.ctx.restore();
    return drawn;
  }

  private drawEnemyAtlas(key: EnemyAtlasKey, state: string, action: string, actionStartedTick: number, now: number, scale: number, snapshot: WorldSnapshot) {
    const atlas = this.enemyAtlases.get(key);
    const image = this.images.get(`enemy:${key}`);
    if (!atlas || !image?.complete || !image.naturalWidth) return false;
    const animationName = this.animFor(state, action, atlas);
    const animation = atlas.animations[animationName] ?? atlas.animations.idle;
    const tickElapsed = Math.max(0, snapshot.tick - actionStartedTick) * (1000 / SIMULATION_HZ);
    const interpolationElapsed = snapshot.phase === 'paused' ? 0 : Math.max(0, now - this.latestAt);
    const rawElapsed = tickElapsed + interpolationElapsed;
    const total = animation.durationsMs.reduce((sum, value) => sum + value, 0) || 1;
    const elapsed = animation.loop ? rawElapsed % total : Math.min(rawElapsed, total - 1);
    let accumulator = 0;
    let frameIndex = animation.frames[animation.frames.length - 1] ?? 0;
    for (let index = 0; index < animation.frames.length; index++) {
      accumulator += animation.durationsMs[index] ?? 100;
      if (elapsed < accumulator) {
        frameIndex = animation.frames[index];
        break;
      }
    }
    const frame = atlas.frames[frameIndex] ?? atlas.frames[0];
    const width = frame.rect.w * scale;
    const height = frame.rect.h * scale;
    this.ctx.drawImage(
      image,
      frame.rect.x, frame.rect.y, frame.rect.w, frame.rect.h,
      -width * this.clamp01(frame.pivot.x), -height * this.clamp01(frame.pivot.y), width, height,
    );
    return true;
  }

  private drawAtlas(key: string, state: string, action: string, actionStartedTick: number, now: number, scale: number, snapshot: WorldSnapshot) {
    const atlas = this.atlases.get(key);
    const image = this.images.get(key);
    if (!atlas || !image?.complete || !image.naturalWidth) return false;
    const animationName = this.animFor(state, action, atlas);
    const animation = atlas.animations[animationName] ?? atlas.animations.idle;
    const tickElapsed = Math.max(0, snapshot.tick - actionStartedTick) * (1000 / SIMULATION_HZ);
    const interpolationElapsed = snapshot.phase === 'paused' ? 0 : Math.max(0, now - this.latestAt);
    const rawElapsed = tickElapsed + interpolationElapsed;
    const total = animation.durationsMs.reduce((sum, value) => sum + value, 0) || 1;
    const elapsed = animation.loop ? rawElapsed % total : Math.min(rawElapsed, total - 1);
    let accumulator = 0;
    let frameIndex = animation.frames[animation.frames.length - 1] ?? 0;
    for (let index = 0; index < animation.frames.length; index++) {
      accumulator += animation.durationsMs[index] ?? 100;
      if (elapsed < accumulator) {
        frameIndex = animation.frames[index];
        break;
      }
    }

    const frame = atlas.frames[frameIndex] ?? atlas.frames[0];
    const width = frame.rect.w * scale;
    const height = frame.rect.h * scale;
    const source = frame.sourceSize;
    const pivotX = source ? this.clamp01((frame.pivot.x * source.w - frame.rect.x) / frame.rect.w) : this.clamp01(frame.pivot.x);
    const pivotY = source ? this.clamp01((frame.pivot.y * source.h - frame.rect.y) / frame.rect.h) : this.clamp01(frame.pivot.y);
    this.ctx.drawImage(
      image,
      frame.rect.x, frame.rect.y, frame.rect.w, frame.rect.h,
      -width * pivotX, -height * pivotY, width, height,
    );
    return true;
  }

  private animFor(state: string, action: string, atlas: Atlas) {
    if (state.startsWith('telegraph-')) return atlas.animations.specialTell ? 'specialTell' : 'idle';
    if (state.startsWith('special-')) return atlas.animations.punch ? 'punch' : 'idle';
    if (state === 'recover') return atlas.animations.hurt ? 'hurt' : 'idle';
    if (action === 'kick') return atlas.animations.kick ? 'kick' : 'punch';
    if (action === 'punch' || state === 'attack') return 'punch';
    if (state === 'jump') return atlas.animations.jump ? 'jump' : 'idle';
    if (state === 'walk' || state.startsWith('entering')) return 'walk';
    if (state === 'hurt') return 'hurt';
    if (state === 'ko' || state === 'down') return 'ko';
    if (state === 'getup') return atlas.animations.getup ? 'getup' : 'idle';
    return 'idle';
  }

  private clamp01(value: number) { return Math.max(0, Math.min(1, value)); }

  private overlay(text: string) {
    const { ctx, canvas } = this;
    ctx.fillStyle = 'rgba(0,0,0,.68)'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 46px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  }
}
