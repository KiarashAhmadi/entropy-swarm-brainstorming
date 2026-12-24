/**
 * Google Liquid Glass — Shared Zero-Dependency ARIA & Focus Core
 *
 * Shared across Vanilla JS and React 19 components.
 * Provides reduced-motion / reduced-transparency preference hooks, focus trapping,
 * roving tabindex keyboard navigation, dismissable overlays, live-region announcer,
 * and deterministic unique ID generation.
 */

const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

let idCounter = 0;

/**
 * Generates a unique, DOM-safe ID with the given prefix.
 * @param {string} [prefix='glg']
 * @returns {string}
 */
export function uid(prefix = 'glg') {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}

/**
 * Checks whether the user prefers reduced motion.
 * @returns {boolean}
 */
export function prefersReducedMotion() {
  if (!isBrowser || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Checks whether the user prefers reduced transparency.
 * @returns {boolean}
 */
export function prefersReducedTransparency() {
  if (!isBrowser || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-transparency: reduce)').matches;
}

/**
 * Subscribes to system accessibility and color-scheme preference changes.
 * @param {(state: { reducedMotion: boolean, reducedTransparency: boolean, colorScheme: 'light' | 'dark' }) => void} cb
 * @returns {() => void} cleanup function
 */
export function onPreferenceChange(cb) {
  if (!isBrowser || typeof window.matchMedia !== 'function' || typeof cb !== 'function') {
    return () => {};
  }

  const mqlMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const mqlTransparency = window.matchMedia('(prefers-reduced-transparency: reduce)');
  const mqlDark = window.matchMedia('(prefers-color-scheme: dark)');

  const emit = () => {
    cb({
      reducedMotion: mqlMotion.matches,
      reducedTransparency: mqlTransparency.matches,
      colorScheme: mqlDark.matches ? 'dark' : 'light',
    });
  };

  const add = (mql) => {
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', emit);
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(emit);
    }
  };

  const remove = (mql) => {
    if (typeof mql.removeEventListener === 'function') {
      mql.removeEventListener('change', emit);
    } else if (typeof mql.removeListener === 'function') {
      mql.removeListener(emit);
    }
  };

  add(mqlMotion);
  add(mqlTransparency);
  add(mqlDark);

  return () => {
    remove(mqlMotion);
    remove(mqlTransparency);
    remove(mqlDark);
  };
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled]):not([aria-disabled="true"])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(',');

/**
 * Returns visible, tabbable descendants inside a container.
 * @param {HTMLElement} container
 * @returns {HTMLElement[]}
 */
function getFocusableElements(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return [];
  const candidates = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => {
    if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return false;
    if (isBrowser && typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  });
}

/**
 * Creates a reusable keyboard focus trap for modal dialogs, drawers, and popovers.
 * @param {HTMLElement} container
 * @param {{
 *   initialFocus?: HTMLElement | string | (() => HTMLElement | null) | null,
 *   returnFocus?: HTMLElement | boolean,
 *   escapeDeactivates?: boolean,
 *   onEscape?: (e: KeyboardEvent) => void,
 * }} [opts]
 * @returns {{ activate: () => void, deactivate: () => void, isActive: () => boolean }}
 */
export function createFocusTrap(container, opts = {}) {
  let active = false;
  let previousFocused = null;
  let addedTabindex = false;

  const resolveInitialFocus = () => {
    const { initialFocus } = opts;
    if (typeof initialFocus === 'function') return initialFocus();
    if (typeof initialFocus === 'string' && container?.querySelector) {
      return container.querySelector(initialFocus);
    }
    if (initialFocus && typeof initialFocus.focus === 'function') return initialFocus;
    const focusables = getFocusableElements(container);
    return focusables[0] || container;
  };

  const onKeyDown = (e) => {
    if (!active || !container) return;

    if (e.key === 'Escape') {
      if (typeof opts.onEscape === 'function') {
        opts.onEscape(e);
      }
      if (opts.escapeDeactivates !== false) {
        deactivate();
      }
      return;
    }

    if (e.key !== 'Tab') return;

    const focusables = getFocusableElements(container);
    if (focusables.length === 0) {
      e.preventDefault();
      container.focus?.({ preventScroll: true });
      return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const current = document.activeElement;

    if (e.shiftKey) {
      if (current === first || !container.contains(current)) {
        e.preventDefault();
        last.focus();
      }
    } else if (current === last || !container.contains(current)) {
      e.preventDefault();
      first.focus();
    }
  };

  const onFocusIn = (e) => {
    if (!active || !container) return;
    if (container.contains(e.target)) return;
    const focusables = getFocusableElements(container);
    const target = focusables[0] || container;
    target?.focus?.({ preventScroll: true });
  };

  function activate() {
    if (!isBrowser || !container || active) return;
    active = true;
    previousFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    if (!container.hasAttribute('tabindex')) {
      container.setAttribute('tabindex', '-1');
      addedTabindex = true;
    }

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocusIn, true);

    const target = resolveInitialFocus();
    if (target && typeof target.focus === 'function') {
      target.focus({ preventScroll: true });
    }
  }

  function deactivate() {
    if (!isBrowser || !active) return;
    active = false;

    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('focusin', onFocusIn, true);

    if (addedTabindex && container) {
      container.removeAttribute('tabindex');
      addedTabindex = false;
    }

    const returnTarget =
      opts.returnFocus === false
        ? null
        : opts.returnFocus instanceof HTMLElement
          ? opts.returnFocus
          : previousFocused;

    previousFocused = null;
    if (returnTarget && returnTarget.isConnected && typeof returnTarget.focus === 'function') {
      returnTarget.focus({ preventScroll: true });
    }
  }

  return {
    activate,
    deactivate,
    isActive: () => active,
  };
}

/**
 * Attaches WAI-ARIA roving tabindex keyboard navigation to a composite widget.
 * Supports horizontal (RTL-aware), vertical, or bidirectional arrow keys + Home/End.
 *
 * @param {HTMLElement} container
 * @param {string} [itemSelector='[role="tab"], [role="menuitem"], [role="option"], [role="radio"], button']
 * @param {{
 *   orientation?: 'horizontal' | 'vertical' | 'both',
 *   loop?: boolean,
 *   activateOnFocus?: boolean,
 *   onSelect?: (el: HTMLElement, index: number) => void,
 *   filter?: (el: HTMLElement) => boolean,
 * }} [opts]
 * @returns {() => void} cleanup function
 */
export function attachRovingTabindex(
  container,
  itemSelector = '[role="tab"], [role="menuitem"], [role="option"], [role="radio"], button',
  opts = {}
) {
  if (!isBrowser || !container) return () => {};

  const orientation = opts.orientation || 'horizontal';
  const loop = opts.loop !== false;
  const activateOnFocus = Boolean(opts.activateOnFocus);

  const getItems = () =>
    Array.from(container.querySelectorAll(itemSelector)).filter((el) => {
      if (el.disabled || el.getAttribute('aria-disabled') === 'true' || el.hidden) return false;
      if (typeof opts.filter === 'function' && !opts.filter(el)) return false;
      return true;
    });

  const syncTabIndices = (activeEl = null) => {
    const items = getItems();
    if (!items.length) return;
    const chosen =
      (activeEl && items.includes(activeEl) && activeEl) ||
      items.find(
        (el) =>
          el.getAttribute('aria-selected') === 'true' ||
          el.getAttribute('aria-checked') === 'true' ||
          el.getAttribute('aria-current') === 'true' ||
          el.getAttribute('aria-current') === 'page' ||
          el.getAttribute('tabindex') === '0'
      ) ||
      items[0];

    for (const item of items) {
      item.setAttribute('tabindex', item === chosen ? '0' : '-1');
    }
  };

  syncTabIndices();

  const onKeyDown = (e) => {
    const items = getItems();
    if (!items.length) return;

    const current = items.find((el) => el === document.activeElement || el.contains(document.activeElement));
    const idx = current ? items.indexOf(current) : -1;
    if (idx === -1) return;

    const isRtl =
      typeof window.getComputedStyle === 'function' &&
      window.getComputedStyle(container).direction === 'rtl';

    let delta = 0;
    let targetIdx = -1;

    if (orientation === 'horizontal' || orientation === 'both') {
      if (e.key === 'ArrowRight') delta = isRtl ? -1 : 1;
      else if (e.key === 'ArrowLeft') delta = isRtl ? 1 : -1;
    }
    if (orientation === 'vertical' || orientation === 'both') {
      if (e.key === 'ArrowDown') delta = 1;
      else if (e.key === 'ArrowUp') delta = -1;
    }

    if (delta !== 0) {
      targetIdx = loop
        ? (idx + delta + items.length) % items.length
        : Math.max(0, Math.min(items.length - 1, idx + delta));
    } else if (e.key === 'Home') {
      targetIdx = 0;
    } else if (e.key === 'End') {
      targetIdx = items.length - 1;
    }

    if (targetIdx === -1) return;

    e.preventDefault();
    const nextItem = items[targetIdx];
    syncTabIndices(nextItem);
    nextItem.focus();

    if (activateOnFocus) {
      if (typeof opts.onSelect === 'function') {
        opts.onSelect(nextItem, targetIdx);
      } else {
        nextItem.click();
      }
    }
  };

  const onFocusIn = (e) => {
    const items = getItems();
    const hit = items.find((el) => el === e.target || el.contains(e.target));
    if (hit) syncTabIndices(hit);
  };

  container.addEventListener('keydown', onKeyDown);
  container.addEventListener('focusin', onFocusIn);

  return () => {
    container.removeEventListener('keydown', onKeyDown);
    container.removeEventListener('focusin', onFocusIn);
  };
}

/**
 * Makes a floating surface dismissable via Escape key and/or outside pointer clicks.
 * Automatically arms on the next microtask/frame so the opening click does not immediately dismiss.
 *
 * @param {HTMLElement} el
 * @param {(reason: 'escape' | 'outside', event: Event) => void} onDismiss
 * @param {{
 *   escape?: boolean,
 *   outsideClick?: boolean,
 *   triggerEl?: HTMLElement | null,
 *   ignoreElements?: Array<HTMLElement | (() => HTMLElement | null)>,
 * }} [opts]
 * @returns {() => void} cleanup function
 */
export function attachDismissable(el, onDismiss, opts = {}) {
  if (!isBrowser || !el || typeof onDismiss !== 'function') return () => {};

  const handleEscape = opts.escape !== false;
  const handleOutside = opts.outsideClick !== false;
  let armed = false;
  let disposed = false;

  const isIgnored = (target) => {
    if (!target) return false;
    if (el.contains(target)) return true;
    if (opts.triggerEl && opts.triggerEl.contains(target)) return true;
    if (Array.isArray(opts.ignoreElements)) {
      for (const entry of opts.ignoreElements) {
        const node = typeof entry === 'function' ? entry() : entry;
        if (node && node.contains(target)) return true;
      }
    }
    return false;
  };

  const onKeyDown = (e) => {
    if (disposed || !armed || !handleEscape) return;
    if (e.key === 'Escape') {
      onDismiss('escape', e);
    }
  };

  const onPointerDown = (e) => {
    if (disposed || !armed || !handleOutside) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
    for (const node of path) {
      if (node instanceof Node && isIgnored(node)) return;
    }
    onDismiss('outside', e);
  };

  const armTimer = window.setTimeout(() => {
    if (!disposed) armed = true;
  }, 0);

  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('pointerdown', onPointerDown, true);

  return () => {
    disposed = true;
    window.clearTimeout(armTimer);
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('pointerdown', onPointerDown, true);
  };
}

const liveRegions = new Map();
const announceTimers = new Map();

/**
 * Announces a status message to assistive technologies via a shared ARIA live region.
 * @param {string} message
 * @param {'polite' | 'assertive'} [politeness='polite']
 */
export function announce(message, politeness = 'polite') {
  if (!isBrowser || !document.body || !message) return;

  const mode = politeness === 'assertive' ? 'assertive' : 'polite';
  let region = liveRegions.get(mode);

  if (!region || !region.isConnected) {
    region = document.querySelector(`[data-glg-live-region="${mode}"]`);
    if (!region) {
      region = document.createElement('div');
      region.setAttribute('data-glg-live-region', mode);
      region.setAttribute('aria-live', mode);
      region.setAttribute('aria-atomic', 'true');
      region.setAttribute('role', mode === 'assertive' ? 'alert' : 'status');
      Object.assign(region.style, {
        position: 'fixed',
        width: '1px',
        height: '1px',
        padding: '0',
        margin: '-1px',
        overflow: 'hidden',
        clip: 'rect(0, 0, 0, 0)',
        whiteSpace: 'nowrap',
        border: '0',
        pointerEvents: 'none',
      });
      document.body.appendChild(region);
    }
    liveRegions.set(mode, region);
  }

  const prevTimer = announceTimers.get(mode);
  if (prevTimer) window.clearTimeout(prevTimer);

  // Clear first so identical consecutive announcements are re-read by screen readers.
  region.textContent = '';
  const timer = window.setTimeout(() => {
    region.textContent = String(message);
    announceTimers.delete(mode);
  }, 24);
  announceTimers.set(mode, timer);
}
