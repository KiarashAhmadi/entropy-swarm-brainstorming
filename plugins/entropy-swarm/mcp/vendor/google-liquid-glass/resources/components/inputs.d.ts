/** Type declarations for `inputs.js`. Inputs and controls. */

import { GlassComponent } from './component.js';

export declare class GlassSwitch extends GlassComponent {}
export declare class GlassCheckbox extends GlassComponent {}
export declare class GlassSlider extends GlassComponent {}
export declare class GlassCounter extends GlassComponent {}
export declare class GlassInput extends GlassComponent {}
export declare class GlassSearch extends GlassComponent {}
export declare class GlassDateReel extends GlassComponent {}

export declare function initInputs(root?: Document | HTMLElement | null): () => void;
export declare function mountInput(el: HTMLElement): GlassComponent | null;
export declare function getInputInstance(el: HTMLElement): GlassComponent | null;
