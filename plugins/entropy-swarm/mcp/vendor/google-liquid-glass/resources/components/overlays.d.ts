/** Type declarations for `overlays.js`. Overlays and transitions. */

import { GlassComponent } from './component.js';

export declare class GlassPopup extends GlassComponent {}
export declare class GlassSelect extends GlassComponent {}
export declare class GlassDropdownMenu extends GlassComponent {}
export declare class GlassPopover extends GlassComponent {}
export declare class GlassMenu extends GlassComponent {}
export declare class GlassAccordion extends GlassComponent {}
export declare class GlassCarousel extends GlassComponent {}

export declare class GlassDialog extends GlassComponent {
  /** Opens a one-off confirmation and resolves to whether it was confirmed. */
  static confirm(options: Record<string, any>): Promise<any>;
}

export declare class GlassToaster extends GlassComponent {
  /** The page-wide toaster, created on first use. */
  static getDefault(options?: Record<string, any>): GlassToaster;
}

export interface SweepOptions {
  direction?: 'left-to-right' | 'right-to-left' | 'top-to-bottom' | 'bottom-to-top';
  duration?: number;
  label?: string;
  onMidpoint?: () => void | Promise<void>;
  [option: string]: any;
}

export declare function sweepPage(options?: SweepOptions): Promise<void>;
export declare function initOverlays(root?: Document | HTMLElement | null): () => void;
export declare function mountOverlay(el: HTMLElement): GlassComponent | null;
export declare function unmountOverlay(el: HTMLElement, instance: GlassComponent): void;
export declare function getOverlayInstance(el: HTMLElement): GlassComponent | null;
