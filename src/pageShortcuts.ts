const SHORTCUTS = { e: 'everything', s: 'ideas', n: 'daily', t: 'tasks' } as const;
type ShortcutView = (typeof SHORTCUTS)[keyof typeof SHORTCUTS];

type ShortcutEvent = Pick<
    KeyboardEvent,
    'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'repeat' | 'defaultPrevented'
> & {
    target: EventTarget | null;
};

const canNavigate = (event: ShortcutEvent, doc: Pick<Document, 'querySelector'>) =>
    !event.defaultPrevented &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !isEditable(event.target) &&
    !doc.querySelector('dialog[open], [role="dialog"]:not([hidden])');

const isEditable = (target: EventTarget | null) => {
    const closest = (target as Partial<Element> | null)?.closest;
    return (
        typeof closest === 'function' &&
        Boolean(
            closest.call(
                target,
                'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="listbox"]'
            )
        )
    );
};

/** The view a navigation key opens, or null while typing, in a dialog, or with a modifier held. */
export function shortcutView(
    event: ShortcutEvent,
    doc: Pick<Document, 'querySelector'> = document
): ShortcutView | null {
    if (event.repeat || !canNavigate(event, doc)) return null;
    const key = event.key.toLowerCase();
    if (!Object.hasOwn(SHORTCUTS, key)) return null;
    return SHORTCUTS[key as keyof typeof SHORTCUTS];
}

export function shortcutRowDirection(
    event: ShortcutEvent,
    doc: Pick<Document, 'querySelector'> = document
): -1 | 1 | null {
    if (event.shiftKey || !canNavigate(event, doc)) return null;
    return event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : null;
}
