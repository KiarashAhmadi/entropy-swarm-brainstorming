/** Shared type for every component class. There is no runtime `component.js`; import types only. */

/**
 * Loose base for component classes: options and methods are documented per component in
 * references/components.md, and every instance accepts them without a cast.
 */
export declare class GlassComponent {
  constructor(el: HTMLElement, options?: Record<string, any>);
  static mount(el: HTMLElement, options?: Record<string, any>): any;
  static create(options?: Record<string, any>): any;
  readonly el: any;
  destroy(): void;
  [member: string]: any;
}
