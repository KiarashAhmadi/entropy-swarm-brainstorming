/** Type declarations for `actions.js`. Actions and navigation. */

import { GlassComponent } from './component.js';

export declare class GlassButton extends GlassComponent {}
export declare class GlassFAB extends GlassComponent {}
export declare class GlassActionPill extends GlassComponent {}
export declare class GlassButtonGroup extends GlassComponent {}
export declare class GlassTabs extends GlassComponent {}
export declare class GlassLens extends GlassComponent {}
export declare class GlassBadge extends GlassComponent {}
export declare class GlassSlideToConfirm extends GlassComponent {}
export declare class GlassCard extends GlassComponent {}
export declare class TonalCard extends GlassComponent {}

export declare function initActions(root?: Document | HTMLElement | null): () => void;
export declare function mountAction(el: HTMLElement): GlassComponent | null;
export declare function getActionInstance(el: HTMLElement): GlassComponent | null;
