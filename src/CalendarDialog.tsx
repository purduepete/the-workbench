import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { formatEntryDate, localDateKey } from './journal';

export function monthDays(month: Date, weekStartsOn = 1): string[] {
    const first = new Date(month.getFullYear(), month.getMonth(), 1, 12);
    const start = new Date(first);
    start.setDate(first.getDate() - ((first.getDay() - weekStartsOn + 7) % 7));
    return Array.from({ length: 42 }, (_, index) => {
        const date = new Date(start);
        date.setDate(start.getDate() + index);
        return localDateKey(date);
    });
}

const arrowSteps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

export function shiftDay(day: string, amount: number): string {
    const [year, month, date] = day.split('-').map(Number);
    const result = new Date(year, month - 1, date, 12);
    result.setDate(result.getDate() + amount);
    return localDateKey(result);
}

// Fixed and hidden until placed, so the first render cannot reflow a surrounding dialog.
const UNPLACED: CSSProperties = { position: 'fixed', top: 0, left: 0, visibility: 'hidden' };

/** A compact month picker anchored under (or, without room, above) the element that opened it. */
function CalendarPopover({
    anchorRef,
    today,
    selected: initialSelected,
    label,
    counts,
    onSelect,
    onClear,
    onClose,
}: {
    anchorRef: RefObject<HTMLElement | null>;
    today: string;
    selected: string;
    label: string;
    counts?: ReadonlyMap<string, number>;
    onSelect: (date: string) => void;
    onClear?: () => void;
    /** Closes the popover; `refocus` returns focus to the anchor. */
    onClose: (refocus: boolean) => void;
}) {
    const panelRef = useRef<HTMLDivElement>(null);
    const dayRefs = useRef(new Map<string, HTMLButtonElement>());
    const initial = initialSelected.split('-').map(Number);
    const [month, setMonth] = useState(() => new Date(initial[0], initial[1] - 1, 1, 12));
    const [selected, setSelected] = useState(initialSelected);
    const [focusDate, setFocusDate] = useState(initialSelected);
    const [position, setPosition] = useState<CSSProperties>(UNPLACED);
    const days = useMemo(() => monthDays(month), [month]);

    const place = useCallback(() => {
        const rect = anchorRef.current?.getBoundingClientRect();
        const panel = panelRef.current;
        if (!rect || !panel) return;
        const { offsetWidth: width, offsetHeight: height } = panel;
        const below = window.innerHeight - rect.bottom - 8;
        const above = rect.top - 8;
        const openUp = below < height + 4 && above > below;
        const top = openUp ? rect.top - 4 - height : rect.bottom + 4;
        setPosition({
            position: 'fixed',
            top: Math.max(8, Math.min(top, window.innerHeight - height - 8)),
            left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        });
    }, [anchorRef]);

    useLayoutEffect(() => {
        place();
    }, [place, days]);

    // A hidden element cannot take focus, so focus waits until the popover is placed.
    const placed = position !== UNPLACED;
    useLayoutEffect(() => {
        if (placed) dayRefs.current.get(focusDate)?.focus({ preventScroll: true });
    }, [days, focusDate, placed]);

    useEffect(() => {
        const onPointerDown = (event: PointerEvent) => {
            const target = event.target as Node;
            if (!panelRef.current?.contains(target) && !anchorRef.current?.contains(target)) onClose(true);
        };
        const onScroll = (event: Event) => {
            if (!panelRef.current?.contains(event.target as Node)) place();
        };
        document.addEventListener('pointerdown', onPointerDown);
        window.addEventListener('scroll', onScroll, true);
        window.addEventListener('resize', place);
        return () => {
            document.removeEventListener('pointerdown', onPointerDown);
            window.removeEventListener('scroll', onScroll, true);
            window.removeEventListener('resize', place);
        };
    }, [anchorRef, onClose, place]);

    const moveMonth = (amount: number) => {
        setMonth((current) => new Date(current.getFullYear(), current.getMonth() + amount, 1, 12));
    };
    const monthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
    const goToDay = (next: string) => {
        const [year, monthNumber] = next.split('-').map(Number);
        if (year !== month.getFullYear() || monthNumber - 1 !== month.getMonth())
            setMonth(new Date(year, monthNumber - 1, 1, 12));
        setSelected(next);
        setFocusDate(next);
        dayRefs.current.get(next)?.focus({ preventScroll: true });
    };

    return (
        <div
            ref={panelRef}
            className="calendar-popover"
            role="dialog"
            aria-label="Choose a date"
            style={position}
            onBlur={(event) => {
                const next = event.relatedTarget as Node | null;
                if (next && !panelRef.current?.contains(next) && !anchorRef.current?.contains(next)) onClose(false);
            }}
            onKeyDown={(event) => {
                if (event.key === 'Escape') {
                    // Close only the calendar, not a surrounding modal dialog.
                    event.preventDefault();
                    event.stopPropagation();
                    onClose(true);
                    return;
                }
                const step = arrowSteps[event.key];
                if (!step) return;
                // Arrows always move between days, even when focus is on the month buttons.
                event.preventDefault();
                const from =
                    event.target instanceof HTMLElement
                        ? event.target.closest<HTMLElement>('.calendar-day')?.dataset.day
                        : undefined;
                const start = from ?? (selected.startsWith(monthKey) ? selected : null);
                goToDay(start ? shiftDay(start, step) : `${monthKey}-01`);
            }}
        >
            <div className="calendar-month">
                <button
                    type="button"
                    className="wb-icon-button"
                    aria-label="Previous month"
                    onClick={() => moveMonth(-1)}
                >
                    <ChevronLeft size={16} aria-hidden="true" />
                </button>
                <strong aria-live="polite">
                    {month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                </strong>
                <button type="button" className="wb-icon-button" aria-label="Next month" onClick={() => moveMonth(1)}>
                    <ChevronRight size={16} aria-hidden="true" />
                </button>
            </div>
            <div className="calendar-weekdays" aria-hidden="true">
                {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, index) => (
                    <span key={`${day}-${index}`}>{day}</span>
                ))}
            </div>
            <div className="calendar-grid" role="group" aria-label={label}>
                {days.map((day) => (
                    <button
                        key={day}
                        ref={(element) => {
                            if (element) dayRefs.current.set(day, element);
                            else dayRefs.current.delete(day);
                        }}
                        type="button"
                        className={`calendar-day${counts ? ' calendar-day-counted' : ''}`}
                        data-day={day}
                        data-outside-month={day.slice(0, 7) !== monthKey}
                        data-today={day === today}
                        aria-label={
                            counts
                                ? `${formatEntryDate(day)}, ${counts.get(day) ?? 0} ${counts.get(day) === 1 ? 'entry' : 'entries'}`
                                : formatEntryDate(day)
                        }
                        aria-pressed={selected === day}
                        tabIndex={day === focusDate ? 0 : -1}
                        onClick={() => onSelect(day)}
                    >
                        <span>{Number(day.slice(-2))}</span>
                        {counts && <small aria-hidden="true">{counts.get(day) || '\u00a0'}</small>}
                    </button>
                ))}
            </div>
            <div className="calendar-footer">
                {onClear && (
                    <button type="button" className="wb-text-button" onClick={onClear}>
                        No date
                    </button>
                )}
                <button type="button" className="wb-text-button" onClick={() => onSelect(today)}>
                    Today
                </button>
            </div>
        </div>
    );
}

/** A date chip showing mm/dd/yyyy; clicking it opens a compact calendar to pick another day. */
export function DateField({
    label,
    value,
    onChange,
    empty = false,
    onClear,
    counts,
    displayLabel,
    className,
}: {
    label: string;
    value: string;
    /** Without a handler the date is shown but cannot be changed, as on a saved note or task. */
    onChange?: (date: string) => void;
    empty?: boolean;
    onClear?: () => void;
    counts?: ReadonlyMap<string, number>;
    displayLabel?: string;
    className?: string;
}) {
    const [open, setOpen] = useState(false);
    const [portalTarget, setPortalTarget] = useState<Element | null>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const close = useCallback((refocus: boolean) => {
        setOpen(false);
        if (refocus) triggerRef.current?.focus({ preventScroll: true });
    }, []);
    if (!onChange) {
        return (
            <span className="select-trigger chip-select chip-static">
                <CalendarDays size={14} aria-hidden="true" />
                <span className="sr-only">{label}: </span>
                <span className="select-label">{formatEntryDate(value)}</span>
            </span>
        );
    }
    return (
        <>
            <button
                ref={triggerRef}
                type="button"
                className={`select-trigger chip-select${className ? ` ${className}` : ''}`}
                aria-label={displayLabel ? label : `${label}: ${empty ? 'No date' : formatEntryDate(value)}`}
                aria-haspopup="dialog"
                aria-expanded={open}
                onClick={() => {
                    if (open) {
                        close(true);
                        return;
                    }
                    // A modal dialog sits in the top layer, so the popover must render inside it to stay visible.
                    setPortalTarget(triggerRef.current?.closest('dialog') ?? document.body);
                    setOpen(true);
                }}
            >
                <CalendarDays size={14} aria-hidden="true" />
                <span className="select-label">{displayLabel ?? (empty ? 'No date' : formatEntryDate(value))}</span>
            </button>
            {open &&
                portalTarget &&
                createPortal(
                    <CalendarPopover
                        anchorRef={triggerRef}
                        today={localDateKey(new Date())}
                        selected={value}
                        label={label}
                        counts={counts}
                        onClose={close}
                        onClear={
                            onClear
                                ? () => {
                                      onClear();
                                      close(true);
                                  }
                                : undefined
                        }
                        onSelect={(date) => {
                            onChange(date);
                            close(true);
                        }}
                    />,
                    portalTarget
                )}
        </>
    );
}
