import { afterEach, describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { normalizePlayerAvatar, DEFAULT_PLAYER_AVATAR, PLAYER_BODY_STYLES, PLAYER_HAIR_STYLES } from '../src/onboarding/player-avatar-model.js';
import { playerAvatarPayload, PlayerAvatarPreview } from '../src/onboarding/player-avatar';
import { createVesselAvatarMesh, disposeVesselAvatar, refreshVesselFromPayload, updateVesselAvatarAnimation } from '../src/lib/agents/vessel-avatar-3d';
import { setupVesselDomGlobals } from './helpers/vessel-dom';
import { MeleeTableInstance } from '../src/alchm-chart/melee-table.js';
import { liveWalletSync } from '../src/lib/agents/live-wallet-sync';
import { createPlayerSetup, loadPlayerSetup, savePlayerSetup } from '../src/onboarding/player-setup.js';
import { DemoSession } from '../src/alchm-chart/demo-session.js';

const rigs: THREE.Group[] = [];
afterEach(() => { rigs.splice(0).forEach(disposeVesselAvatar); liveWalletSync.clearCache(); });
describe('Custom player avatar', () => {
  test('normalizes only supported local choices and never accepts historical or remote assets', () => {
    const invalid = normalizePlayerAvatar({ bodyStyle:'historical',hairStyle:'einstein',garmentColor:'url(x)',
      skinColor:'#aBc123',avatarModelUrl:'https://example.com/model.glb',headMeshUrl:'/historical.json',key:'socrates' });
    expect(invalid).toEqual({ ...DEFAULT_PLAYER_AVATAR,skinColor:'#abc123' });
    const changed = normalizePlayerAvatar(); changed.garmentColor = '#ffffff';
    expect(normalizePlayerAvatar().garmentColor).toBe(DEFAULT_PLAYER_AVATAR.garmentColor);
  });
  test('old saved looks receive safe defaults, while slider strings are rounded and bounded', () => {
    expect(normalizePlayerAvatar({bodyStyle:'coat',hairStyle:'bun'})).toEqual({...DEFAULT_PLAYER_AVATAR,bodyStyle:'coat',hairStyle:'bun'});
    expect(normalizePlayerAvatar({height:'1.091',build:'0.91',eyeColor:'#Aa00CC'})).toMatchObject({height:1.09,build:.91,eyeColor:'#aa00cc'});
    expect(normalizePlayerAvatar({height:100,build:-100})).toMatchObject({height:1.12,build:.82});
    expect(normalizePlayerAvatar({height:-100,build:100})).toMatchObject({height:.88,build:1.18});
    for (const invalid of ['', ' ', null, true, [], {}, Infinity, NaN, 'not a number']) {
      expect(normalizePlayerAvatar({height:invalid,build:invalid})).toMatchObject({height:1,build:1});
    }
    expect(normalizePlayerAvatar({faceStyle:'newton',faceAccent:'external',headwear:'url(x)',relic:'socrates',eyeColor:'red'})).toEqual(DEFAULT_PLAYER_AVATAR);
  });
  test('the same customization builds a distinct human rig for every body and hair choice', () => {
    for (const bodyStyle of PLAYER_BODY_STYLES) for (const hairStyle of PLAYER_HAIR_STYLES) {
      const payload = playerAvatarPayload({ handle:'Socrates',faction:4,avatar:{bodyStyle,hairStyle,skinColor:'#6b3f2d'} });
      expect(payload).toMatchObject({ key:'player-avatar',provenance:'user',handle:'Socrates',faction:4,seals:[] });
      expect(payload.appearance!.headSilhouette.crownStyle).toBe(`seeker-${hairStyle}`);
      expect(payload.appearance!.avatarModelUrl).toBeUndefined(); expect(payload.appearance!.portraitUrl).toBeUndefined();
      const rig = createVesselAvatarMesh(payload); rigs.push(rig);
      expect(rig.userData.portraitHead).toBeUndefined();
      expect(rig.userData.silhouette.head.userData.crownStyle).toBe(`seeker-${hairStyle}`);
      expect(rig.userData.appearance.lowerBodyStyle).toBe({robe:'full-robe',coat:'trousers-boots',armor:'armored-cuisses'}[bodyStyle]);
      expect((rig.getObjectByName('HeadMesh') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>).material.color.getHexString()).toBe('6b3f2d');
    }
  });
  test('custom color updates reach the articulated hands, sleeves, lower cloth and trim', () => {
    const rig = createVesselAvatarMesh(playerAvatarPayload()); rigs.push(rig);
    const next = playerAvatarPayload({ avatar:{garmentColor:'#b02040',skinColor:'#4a2c1b',trimColor:'#d0e0f0',hairColor:'#888888'} });
    refreshVesselFromPayload(rig,next);
    for (const material of rig.userData.appearanceMaterials.cloth) expect(material.color.getHexString()).toBe('b02040');
    for (const material of rig.userData.appearanceMaterials.skin) expect(material.color.getHexString()).toBe('4a2c1b');
    for (const material of rig.userData.appearanceMaterials.trim) expect(material.color.getHexString()).toBe('d0e0f0');
    expect(rig.userData.agentPayload.appearance).toEqual(next.appearance);
  });
  test('shape-only and eye-only refreshes change the rig while preserving the board ring and animated proportions', () => {
    const rig = createVesselAvatarMesh(playerAvatarPayload()); rigs.push(rig);
    const ring = rig.userData.footRing, ringScale = ring.scale.clone();
    const rootScale = rig.scale.clone();
    refreshVesselFromPayload(rig,playerAvatarPayload({avatar:{height:1.12,build:.82,faceStyle:'angular'}}));
    expect(rig.userData.rig.scale.toArray()).toEqual([.82,1.12,.82]);
    expect(rig.scale.toArray()).toEqual(rootScale.toArray());
    expect(rig.userData.footRing).toBe(ring); expect(ring.scale.toArray()).toEqual(ringScale.toArray());
    const head = rig.getObjectByName('HeadMesh')!;
    expect(head.scale.toArray()).toEqual([.85,1.13,1.08]);
    const eyePosition = new THREE.Vector3(); rig.userData.leftEye.getWorldPosition(eyePosition);
    // Eye surfaces must be in front of the rounded head rather than buried in it.
    expect(eyePosition.z).toBeGreaterThan(.28 * 1.08 * .82);
    refreshVesselFromPayload(rig,playerAvatarPayload({avatar:{height:1.12,build:.82,faceStyle:'angular',eyeColor:'#71aa39'}}));
    for (const eye of [rig.userData.leftEye,rig.userData.rightEye]) {
      expect(eye.material.color.getHexString()).toBe('71aa39');
      expect(eye.material.emissive.getHexString()).toBe('71aa39');
    }
    for (const state of ['idle','travel','contest-attack','victory'] as const) updateVesselAvatarAnimation(rig,.1,1,state);
    expect(rig.userData.rig.scale.toArray()).toEqual([.82,1.12,.82]);
    expect(rig.userData.agentPayload.appearance.bodyProportions).toEqual({height:1.12,build:.82});
  });
  test('individual face, headwear and relic edits replace actual attachments in the existing rig', () => {
    const rig = createVesselAvatarMesh(playerAvatarPayload()); rigs.push(rig);
    const sourceNames = (group: THREE.Group) => {
      const names: string[] = [];
      group.traverse(node => names.push(node.name,...(node.userData.sourceNames ?? [])));
      return names;
    };
    for (const [faceAccent, expected] of Object.entries({glasses:'WireSpectacles',goatee:'GoateeAccent',beard:'PhilosopherBeard'})) {
      refreshVesselFromPayload(rig,playerAvatarPayload({avatar:{faceAccent}}));
      expect(sourceNames(rig.userData.silhouette.head)).toContain(expected);
    }
    for (const [headwear, expected] of Object.entries({gem:'HeadwearCircletGem',crown:'HeadwearSpike',plume:'HeadwearPlume',ribbon:'CoiffureRibbon'})) {
      refreshVesselFromPayload(rig,playerAvatarPayload({avatar:{headwear}}));
      expect(sourceNames(rig.userData.silhouette.head)).toContain(expected);
      expect(sourceNames(rig.userData.silhouette.head)).not.toContain('PhilosopherBeard');
    }
    for (const [relic, expected] of Object.entries({prism:'prism-octahedron',phial:'radium-phial-luminary',quill:'quill-and-first-folio',astrolabe:'solar-astrolabe'})) {
      const previous = rig.userData.relic;
      refreshVesselFromPayload(rig,playerAvatarPayload({avatar:{relic}}));
      expect(rig.userData.relic).not.toBe(previous);
      expect(rig.userData.relic.userData.signatureRelic).toBe(expected);
      expect(rig.userData.relic.parent).toBe(rig.userData.rightHandSocket);
      expect(sourceNames(rig.userData.relic).length).toBeGreaterThan(1);
      expect(previous.parent).not.toBe(rig.userData.rightHandSocket);
    }
  });
  test('replacing customized attachments releases their GPU resources exactly once', () => {
    const rig = createVesselAvatarMesh(playerAvatarPayload({avatar:{faceAccent:'beard',headwear:'crown',relic:'prism'}})); rigs.push(rig);
    const resources = new Map<THREE.BufferGeometry | THREE.Material,number>();
    for (const part of Object.values(rig.userData.silhouette) as THREE.Group[]) part?.traverse(node => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const resource of [mesh.geometry,...(Array.isArray(mesh.material) ? mesh.material : [mesh.material])]) resources.set(resource,0);
    });
    for (const resource of resources.keys()) resource.addEventListener('dispose',() => resources.set(resource,resources.get(resource)!+1));
    refreshVesselFromPayload(rig,playerAvatarPayload({avatar:{faceAccent:'glasses',headwear:'ribbon',relic:'quill'}}));
    expect(resources.size).toBeGreaterThan(0); expect([...resources.values()].every(count => count === 1)).toBe(true);
    disposeVesselAvatar(rig); rigs.pop();
    expect([...resources.values()].every(count => count === 1)).toBe(true);
  });
  test('local saving and a retry preserve the exact customized appearance independently of later edits', () => {
    const avatar = normalizePlayerAvatar({height:.91,build:1.14,faceStyle:'soft',faceAccent:'glasses',headwear:'plume',relic:'phial',eyeColor:'#dd2299'});
    let stored = '';
    const storage = {getItem:() => stored || null,setItem:(_key:string,value:string) => { stored = value; }};
    const profile = createPlayerSetup({now:Date.UTC(2026,10,27),avatar});
    savePlayerSetup(profile,storage);
    expect(loadPlayerSetup(storage)!.avatar).toEqual(avatar);
    const session = new DemoSession({storage:null});
    const table: any = session.registerRound({isPractice:true,practiceId:'avatar-first',state:'Playing',currentTrick:1,
      seats:[{seatId:1,isHuman:true,handle:profile.handle,faction:profile.faction,playerAvatar:avatar,hand:[]}],plays:[],tricks:[],trickPlays:[]});
    table.seats[0].playerAvatar.eyeColor = '#000000';
    const retry = session.retryRound({isPractice:true,initialDeal:table.initialDeal});
    expect(retry.seats[0].playerAvatar).toEqual(loadPlayerSetup(storage)!.avatar);
    expect(playerAvatarPayload({avatar:retry.seats[0].playerAvatar}).appearance).toEqual(playerAvatarPayload({avatar:profile.avatar}).appearance);
  });
  test('changing only the hair replaces its geometry through the actual preview refresh path', () => {
    const rig = createVesselAvatarMesh(playerAvatarPayload({avatar:{hairStyle:'short'}})); rigs.push(rig);
    let previous = rig.userData.silhouette.head;
    for (const hairStyle of ['long','bun','shaved','short']) {
      refreshVesselFromPayload(rig,playerAvatarPayload({avatar:{hairStyle}}));
      const head = rig.userData.silhouette.head;
      expect(head).not.toBe(previous);
      expect(head.userData.crownStyle).toBe(`seeker-${hairStyle}`);
      expect(rig.userData.appearance.headSilhouette.crownStyle).toBe(`seeker-${hairStyle}`);
      expect(head.children.length > 0).toBe(hairStyle !== 'shaved');
      if (hairStyle === 'bun') {
        expect(head.children.some((mesh:any) => mesh.name === 'SeekerBun' || mesh.userData.sourceNames?.includes('SeekerBun'))).toBe(true);
      }
      previous = head;
    }
  });
  test('without WebGL the preview stays descriptive, editable and disposable', () => {
    const env = setupVesselDomGlobals();
    try {
      const host = env.document.createElement('div'); env.document.body.append(host);
      const preview = new PlayerAvatarPreview(host,{handle:'Ada',faction:2,avatar:{bodyStyle:'coat'}});
      expect(host.textContent).toContain('Ada · Mercury · coat avatar');
      preview.update({handle:'Aster',faction:1,avatar:{bodyStyle:'armor'}});
      expect(host.textContent).toContain('Aster · Moon · armor avatar');
      preview.destroy(); preview.destroy(); expect(host.children).toHaveLength(0);
    } finally { env.cleanup(); }
  });
  test('the actual demo player panel retains one customized preview across trick repaints', async () => {
    const env = setupVesselDomGlobals(); let view: MeleeTableInstance | undefined;
    try {
      const host = env.document.createElement('div'); env.document.body.append(host);
      const human = {seatId:1,handle:'Aster',isHuman:true,faction:3,playerAvatar:normalizePlayerAvatar({bodyStyle:'coat',height:1.1,build:.92,
        faceStyle:'angular',faceAccent:'glasses',headwear:'gem',relic:'quill',eyeColor:'#cc8811'}),hand:[]};
      const table:any = {isPractice:true,state:'Playing',tableId:9000,zoneId:0,roundIndex:1,currentTrick:1,trumpSuit:'wands',
        seats:[human,{seatId:2,handle:'Newton',isHuman:false,faction:6,hand:[]}],plays:[],tricks:[],trickPlays:[],ladder:{},demoSession:{balances:{},rounds:[]}};
      view = new MeleeTableInstance({el:host,table,seats:table.seats});
      view._renderArena = () => {}; view.mount();
      for (let i=0;i<20;i++) await Promise.resolve();
      const first = view._playerAvatarHost;
      expect(first.textContent).toContain('Aster · Venus · coat avatar');
      expect(view._playerAvatarPreview).toBeDefined();
      expect(view._playerAvatarPreview.profile.avatar).toEqual(human.playerAvatar);
      table.currentTrick = 2; view.setData({table});
      expect(view._playerAvatarHost).toBe(first);
      expect(host.querySelectorAll('.mt-player-vessel')).toHaveLength(1);
      view.destroy(); expect(view._playerAvatarPreview).toBeNull();
    } finally { view?.destroy(); env.cleanup(); }
  });
});
