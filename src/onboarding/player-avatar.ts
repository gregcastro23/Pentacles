import type { RatedAgentPayload } from '../lib/agents/rating-contract';
import { SACRED_STAT_KEYS, computeRelativeAdvantage, resolveArchetype } from '../lib/agents/rating-contract';
import type { VesselAppearanceProfile, VesselCrownStyle } from '../lib/agents/vessel-appearance-manifest';
import { VesselModelPreview } from '../lib/agents/vessel-model-preview';
import { PLANET_NAMES } from '../alchm-chart/historical-agents.js';
import { normalizePlayerAvatar } from './player-avatar-model.js';

export interface PlayerAvatarProfile { handle?: string; faction?: number; avatar?: unknown }

/** The procedural human rig uses no roster portrait, measured head, or external model. */
export function playerAvatarPayload(profile: PlayerAvatarProfile = {}): RatedAgentPayload {
  const avatar = normalizePlayerAvatar(profile.avatar);
  const faction = Number.isInteger(profile.faction) && profile.faction! >= 0 && profile.faction! <= 9 ? profile.faction! : 0;
  const garments = {
    robe: { mantleStyle: 'scholar-robe', collarStyle: 'none', lowerBodyStyle: 'full-robe' },
    coat: { mantleStyle: 'enlightenment-coat', collarStyle: 'high-cravat', lowerBodyStyle: 'trousers-boots' },
    armor: { mantleStyle: 'plate-armor-cuirass', collarStyle: 'plate-gorget', lowerBodyStyle: 'armored-cuisses' },
  } as const;
  const garment = garments[avatar.bodyStyle as keyof typeof garments];
  const faces = {
    soft: { jawWidth: 1.07, browDepth: .95, cranialHeight: 1 },
    oval: { jawWidth: .98, browDepth: 1, cranialHeight: 1.06 },
    angular: { jawWidth: .85, browDepth: 1.08, cranialHeight: 1.13 },
  } as const;
  const faceAccents = { none:'none', glasses:'wire-spectacles', goatee:'goatee-accent', beard:'philosopher-beard' } as const;
  const headwear = { none:'none', gem:'circlet-gem', crown:'crown-spikes', plume:'feather-plume', ribbon:'coiffure-ribbon' } as const;
  const relics = { astrolabe:'solar-astrolabe', prism:'prism-octahedron', phial:'radium-phial-luminary', quill:'quill-and-first-folio' } as const;
  const appearance: VesselAppearanceProfile = {
    era: 'astral',
    headSilhouette: { crownStyle: `seeker-${avatar.hairStyle}` as VesselCrownStyle,
      faceProportion: { ...faces[avatar.faceStyle as keyof typeof faces] } },
    bodyProportions: { height: avatar.height, build: avatar.build },
    garmentSilhouette: { mantleStyle: garment.mantleStyle, collarStyle: garment.collarStyle },
    lowerBodyStyle: garment.lowerBodyStyle, signatureRelic: relics[avatar.relic as keyof typeof relics],
    modularTraits: { headwearAccent:headwear[avatar.headwear as keyof typeof headwear],collarPauldronAccent:'none',
      faceAccent:faceAccents[avatar.faceAccent as keyof typeof faceAccents],offHandAccessory:'none' },
    paletteOverrides: { primaryGarmentHex:avatar.garmentColor, secondaryTrimHex:avatar.trimColor,
      hairOrCrownHex:avatar.hairColor, skinOrMaterialToneHex:avatar.skinColor, eyeHex:avatar.eyeColor },
  };
  const ratings = Object.fromEntries(SACRED_STAT_KEYS.map(key => [key,25])) as RatedAgentPayload['ratings'];
  const relativeAdvantage = computeRelativeAdvantage(ratings);
  return {
    key:'player-avatar', handle:typeof profile.handle === 'string' && profile.handle.trim() ? profile.handle.trim().slice(0,40) : 'You (Seeker)',
    faction,factionName:PLANET_NAMES[faction], provenance:'user',isPlaceholder:true, appearance,
    ratings,relativeAdvantage,ovr:25,archetype:resolveArchetype(relativeAdvantage),
    esms:{essence:0,spirit:0,matter:0,substance:0},seals:[],
    surge:{meter:0,active:false,surgeType:'equilibrium',monica:null,monicaState:'absent',heat:0,reactivity:0,statBoosts:{}},
  };
}

/** One disposable preview. It owns its clock and pauses drawing while hidden. */
export class PlayerAvatarPreview {
  private model?: VesselModelPreview;
  private profile: PlayerAvatarProfile;
  private bodyStyle = '';
  private frame = 0;
  private destroyed = false;
  private fallback: HTMLElement;
  private motion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)') : undefined;
  constructor(private host: HTMLElement, profile: PlayerAvatarProfile = {}) {
    this.profile = profile;
    this.fallback = document.createElement('p'); this.fallback.className = 'player-avatar-fallback';
    this.fallback.setAttribute('role','status'); this.host.append(this.fallback);
    this.build();
    if (this.model && typeof requestAnimationFrame === 'function') this.frame = requestAnimationFrame(this.tick);
  }
  private build() {
    this.model?.destroy(); this.model = undefined;
    const payload = playerAvatarPayload(this.profile);
    this.bodyStyle = normalizePlayerAvatar(this.profile.avatar).bodyStyle;
    this.fallback.textContent = `${payload.handle} · ${payload.factionName} · ${this.bodyStyle} avatar`;
    this.fallback.hidden = false;
    try {
      // DOM-only views remain useful without creating a renderer or a clock.
      if (typeof document.createElement('canvas').getContext !== 'function') return;
      this.model = new VesselModelPreview(this.host,payload, available => {
        this.fallback.hidden = available;
      });
      this.fallback.hidden = true;
    } catch {
      // The form and demo remain playable when WebGL is unavailable.
      for (const canvas of this.host.querySelectorAll('canvas')) canvas.remove();
    }
  }
  update(profile: PlayerAvatarProfile) {
    if (this.destroyed) return;
    this.profile = profile;
    if (normalizePlayerAvatar(profile.avatar).bodyStyle !== this.bodyStyle) this.build();
    else if (this.model) this.model.update(playerAvatarPayload(profile));
    else this.build();
    const payload = playerAvatarPayload(profile);
    this.fallback.textContent = `${payload.handle} · ${payload.factionName} · ${this.bodyStyle} avatar`;
    this.host.querySelector('canvas')?.setAttribute('aria-label',`3D avatar of ${payload.handle}. Drag or use left and right arrow keys to turn. Home resets the view.`);
    if (this.model && !this.frame && typeof requestAnimationFrame === 'function') this.frame = requestAnimationFrame(this.tick);
  }
  private tick = (time:number) => {
    if (this.destroyed) return;
    this.frame = requestAnimationFrame(this.tick);
    if (document.hidden || this.host.closest('[hidden], [inert]') || !this.host.getClientRects().length) return;
    this.model?.render(time,this.motion?.matches ?? false);
  };
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.frame);
    this.frame = 0; this.model?.destroy(); this.model = undefined; this.fallback.remove();
  }
}
