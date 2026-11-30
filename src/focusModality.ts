/**
 * Marks the page while the mouse or touch is the current input, so focus rings only show for keyboard use.
 * Chrome treats focus restored after Escape (closing a dialog, menu or picker) as keyboard focus, which would
 * otherwise draw a ring on the mouse-clicked button that opened it. Every `:focus-visible` rule in the
 * stylesheets adds `:not(.pointer-input *)`; focusModality.test.ts checks this.
 */
export const POINTER_INPUT_CLASS = 'pointer-input';

const focusMovingKeys = new Set([
    'Tab',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'Home',
    'End',
    'PageUp',
    'PageDown',
]);

export function trackFocusModality(root: HTMLElement = document.documentElement) {
    const pointer = () => root.classList.add(POINTER_INPUT_CLASS);
    const keyboard = (event: KeyboardEvent) => {
        if (focusMovingKeys.has(event.key)) root.classList.remove(POINTER_INPUT_CLASS);
    };
    window.addEventListener('pointerdown', pointer, true);
    window.addEventListener('keydown', keyboard, true);
    return () => {
        window.removeEventListener('pointerdown', pointer, true);
        window.removeEventListener('keydown', keyboard, true);
    };
}
