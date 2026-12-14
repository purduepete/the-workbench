import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { monthDays, shiftDay } from './CalendarDialog';
import { formatEntryDate, localDateKey } from './journal';

export type DateRange = { start: string; end: string; anchor: string };

function monthFor(day: string) {
    const [year, month] = day.split('-').map(Number);
    return new Date(year, month - 1, 1, 12);
}

export function RailCalendar({
    today,
    range,
    counts,
    onSelect,
    onClear,
}: {
    today: string;
    range: DateRange | null;
    counts: ReadonlyMap<string, number>;
    onSelect: (date: string, extend: boolean) => void;
    onClear: () => void;
}) {
    const [month, setMonth] = useState(() => monthFor(today));
    const [focusDate, setFocusDate] = useState(today);
    const [touchPending, setTouchPending] = useState(false);
    const dayRefs = useRef(new Map<string, HTMLButtonElement>());
    const shouldFocus = useRef(false);
    const pointerType = useRef('');
    const days = useMemo(() => monthDays(month, 0), [month]);
    const monthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;

    useLayoutEffect(() => {
        if (!shouldFocus.current) return;
        dayRefs.current.get(focusDate)?.focus({ preventScroll: true });
        shouldFocus.current = false;
    }, [days, focusDate]);

    const focusDay = (day: string) => {
        shouldFocus.current = true;
        setFocusDate(day);
        setMonth(monthFor(day));
        if (day === focusDate && day.slice(0, 7) === monthKey) {
            dayRefs.current.get(day)?.focus({ preventScroll: true });
            shouldFocus.current = false;
        }
    };
    const selectDay = (day: string, extend: boolean) => {
        onSelect(day, extend);
        focusDay(day);
    };
    const moveMonth = (amount: number) => {
        const next = new Date(month.getFullYear(), month.getMonth() + amount, 1, 12);
        setFocusDate(localDateKey(next));
        setMonth(next);
    };

    const summary = useMemo(() => {
        if (!range) return null;
        let days = 0;
        let entries = 0;
        for (let day = range.start; day <= range.end; day = shiftDay(day, 1)) {
            days += 1;
            entries += counts.get(day) ?? 0;
        }
        return `${days} ${days === 1 ? 'day' : 'days'} · ${entries} ${entries === 1 ? 'entry' : 'entries'}`;
    }, [range, counts]);

    return (
        <section className="wb-calendar" aria-label="Filter by date">
            <div className="wb-calendar-month">
                <strong aria-live="polite">
                    {month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                </strong>
                <button
                    className="wb-icon-button"
                    type="button"
                    aria-label="Previous month"
                    onClick={() => moveMonth(-1)}
                >
                    <ChevronLeft size={16} aria-hidden="true" />
                </button>
                <button className="wb-icon-button" type="button" aria-label="Next month" onClick={() => moveMonth(1)}>
                    <ChevronRight size={16} aria-hidden="true" />
                </button>
            </div>
            <div className="wb-calendar-weekdays" aria-hidden="true">
                {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((day) => (
                    <span key={day}>{day}</span>
                ))}
            </div>
            <div
                className="wb-calendar-grid"
                role="group"
                aria-label="Calendar days"
                aria-describedby="wb-calendar-help"
                onPointerDown={(event) => {
                    pointerType.current = event.pointerType;
                }}
                onPointerCancel={() => {
                    pointerType.current = '';
                }}
                onKeyDown={(event) => {
                    const target =
                        event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-day]') : null;
                    const day = target?.dataset.day;
                    if (!day) return;
                    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
                    if (step) {
                        event.preventDefault();
                        const next = shiftDay(day, step);
                        if (event.shiftKey) {
                            setTouchPending(false);
                            selectDay(next, true);
                        } else focusDay(next);
                    } else if (event.shiftKey && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault();
                        setTouchPending(false);
                        selectDay(day, true);
                    }
                }}
            >
                {days.map((day, index) => {
                    const count = counts.get(day) ?? 0;
                    // Neighbors outside the visible grid count as outside the range so the outline closes at the grid edge.
                    const inRange = (date: string | undefined) =>
                        Boolean(range && date && date >= range.start && date <= range.end);
                    const selected = inRange(day);
                    return (
                        <button
                            key={day}
                            ref={(element) => {
                                if (element) dayRefs.current.set(day, element);
                                else dayRefs.current.delete(day);
                            }}
                            type="button"
                            className="wb-calendar-day"
                            data-day={day}
                            data-outside-month={day.slice(0, 7) !== monthKey}
                            data-today={day === today}
                            data-range-start={day === range?.start}
                            data-range-end={day === range?.end}
                            data-range-above={selected && inRange(days[index - 7])}
                            data-range-below={selected && inRange(days[index + 7])}
                            aria-pressed={selected}
                            aria-current={day === today ? 'date' : undefined}
                            aria-label={`${formatEntryDate(day)}, ${count} ${count === 1 ? 'entry' : 'entries'}`}
                            tabIndex={day === focusDate ? 0 : -1}
                            onClick={(event) => {
                                const touch = event.detail !== 0 && pointerType.current === 'touch';
                                pointerType.current = '';
                                const extend = touch ? touchPending : event.shiftKey;
                                setTouchPending(touch && !touchPending);
                                selectDay(day, extend);
                            }}
                        >
                            <span>{Number(day.slice(-2))}</span>
                            {count > 0 && <small aria-hidden="true">{count}</small>}
                        </button>
                    );
                })}
            </div>
            <span className="sr-only" id="wb-calendar-help" aria-live="polite">
                {touchPending
                    ? 'Tap an end date to select an inclusive range.'
                    : 'Select a date and Shift-click or tap another date to select an inclusive range.'}
            </span>
            <div className="wb-calendar-actions">
                <button
                    type="button"
                    className="wb-text-button"
                    onClick={() => {
                        setTouchPending(false);
                        onClear();
                    }}
                >
                    Clear
                </button>
                {summary && (
                    <span className="wb-calendar-summary" aria-live="polite">
                        {summary}
                    </span>
                )}
                <button
                    type="button"
                    className="wb-text-button"
                    onClick={() => {
                        setTouchPending(false);
                        onSelect(today, false);
                        setFocusDate(today);
                        setMonth(monthFor(today));
                    }}
                >
                    Today
                </button>
            </div>
        </section>
    );
}
