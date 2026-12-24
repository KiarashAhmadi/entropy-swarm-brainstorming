/** Type declarations for the component kit entry point. */

import type { GlassOptions } from '../core/index.js';
import type { GlassComponent } from './component.js';

export type { GlassOptions } from '../core/index.js';
export type { GlassComponent } from './component.js';
export {
  GlassButton, GlassFAB, GlassActionPill, GlassButtonGroup, GlassTabs, GlassLens, GlassBadge,
  GlassSlideToConfirm, GlassCard, TonalCard, initActions,
} from './actions.js';
export {
  GlassSwitch, GlassCheckbox, GlassSlider, GlassCounter, GlassInput, GlassSearch, GlassDateReel, initInputs,
} from './inputs.js';
export {
  GlassPopup, GlassSelect, GlassDropdownMenu, GlassPopover, GlassMenu, GlassDialog, GlassAccordion,
  GlassToaster, GlassCarousel, sweepPage, initOverlays,
} from './overlays.js';

/** Starts glass for a whole page or app, in any stack, and keeps up with DOM rendered later. */
export declare function mountGlass(root?: Document | HTMLElement | null, options?: GlassOptions): () => void;

/** The component mounted on a `[data-glg-component]` element, for imperative calls. */
export declare function getGlassInstance(el: Element | null): GlassComponent | null;

export declare function initAllComponents(root?: Document | HTMLElement | null): () => void;

export declare const COMPONENT_VERBS: ReadonlyArray<{
  verb: string;
  components: string[];
  category: string;
  materialRole: string;
  attribute: string;
  description: string;
}>;
