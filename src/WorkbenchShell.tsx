import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
    CSSProperties,
    FocusEvent as ReactFocusEvent,
    MouseEvent as ReactMouseEvent,
    PointerEvent as ReactPointerEvent,
    ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
    AlignLeft,
    Archive,
    ArchiveRestore,
    ArrowRight,
    Boxes,
    Briefcase,
    Building2,
    CalendarOff,
    Check,
    ChevronDown,
    ChevronRight,
    CloudOff,
    Copy,
    Ellipsis,
    FileText,
    Folder,
    Globe,
    GripVertical,
    House,
    ListTodo,
    Maximize2,
    Menu,
    Minimize2,
    Minus,
    Pencil,
    PanelLeftClose,
    PanelLeftOpen,
    Pin,
    PinOff,
    Plus,
    RefreshCw,
    Search,
    Settings,
    Trash2,
    X,
} from 'lucide-react';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import {
    arrayMove,
    SortableContext,
    sortableKeyboardCoordinates,
    useSortable,
    verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { ServerTask, TaskSplitMutation } from '../shared/tasks';
import { commentLimits } from '../shared/contracts';
import { statusForSolution } from '../shared/status';
import type { Solution } from '../shared/contracts';
import type { NoteComment } from './commentsSync';
import { commentaryId, sectionKey, sectionKeys, WHOLE_NOTE } from './commentary';
import type { GlobalNote } from './globalNotesSync';
import { formatEntryDate, localDateKey, noteHeading } from './journal';
import type { JournalEntry } from './journal';
import { GithubIssueActions, IssueMetaLink } from './GithubIssue';
import { EntryDialog } from './EntryDialog';
import { CompaniesDialog } from './CompaniesDialog';
import { RailCalendar } from './RailCalendar';
import type { DateRange } from './RailCalendar';
import type { EntryTarget, EntryType } from './EntryDialog';
import { SolutionsDialog } from './IdeasPage';
import type { IdeaInput } from './IdeasPage';
import { MarkdownNoteBody } from './MarkdownNote';
import type { SectionCommand } from './MarkdownNote';
import { countMarkdownTasks, markdownTaskItems, setAllMarkdownTasks, splitMarkdownTasks } from './markdownTasks';
import { DetachedCommentary } from './NoteComments';
import { DialogCloseButton } from './DialogClose';
import { kindOf } from './NoteCategories';
import type { NoteSaveInput } from './NotesPage';
import { useSearchHighlight } from './searchHighlight';
import { SelectField } from './SelectField';
import { SyncBadge, worstStatus } from './SyncBadge';
import { shortcutRowDirection, shortcutView } from './pageShortcuts';
import type { TaskInput } from './TasksPage';
import { THEME_ICONS, useTheme } from './ThemeContext';
import { ThemeMenu } from './ThemeMenu';
import type { Idea } from './types';
import type { Route } from './useRoute';
import type { useCommentsSync } from './useCommentsSync';
import type { useCompanies } from './useCompanies';
import type { useGlobalNotesSync } from './useGlobalNotesSync';
import type { useIdeasSync } from './useIdeasSync';
import type { useJournalSync } from './useJournalSync';
import { useJournalOrders } from './useJournalOrders';
import { useArchive } from './useArchive';
import type { ArchiveTarget } from './useArchive';
import { ARCHIVE_BATCH_LIMIT } from '../shared/archive';
import type { useSolutions } from './useSolutions';
import type { useTasksSync } from './useTasksSync';

const STORAGE = {
    rail: 'the-workbench.shell-rail-width',
    reader: 'the-workbench.shell-reader-width',
    readerFontSize: 'the-workbench.reader-font-size',
    columns: 'the-workbench.shell-columns',
    // Versioned so earlier "show completed" choices reset to the hidden default.
    completed: 'the-workbench.shell-hide-completed-v2',
    space: 'the-workbench.shell-space',
    sections: 'the-workbench.shell-collapsed-sections',
    archiveExpanded: 'the-workbench.shell-archive-expanded',
    solutionsExpanded: 'the-workbench.shell-solutions-expanded',
};
const DEFAULT_COLUMNS = { date: 88, title: 360, type: 75, tags: 190 };
const READER_FONT_DEFAULT = 100;
const READER_FONT_MIN = 80;
const READER_FONT_MAX = 200;
const READER_FONT_STEP = 10;
// Every device saves its column widths, so a saved title of the old default (250px) is treated as unset.
const OLD_DEFAULT_TITLE = 250;
type View = 'everything' | 'daily' | 'ideas' | 'archive' | 'tasks' | 'undated' | 'global' | 'pinned';
type SectionPreferences = { undated: boolean };
const DEFAULT_SECTIONS: SectionPreferences = { undated: false };

function readSections(): { values: SectionPreferences; error: string | null } {
    try {
        const saved: unknown = JSON.parse(localStorage.getItem(STORAGE.sections) ?? '{}');
        if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Invalid preferences');
        const values = { ...DEFAULT_SECTIONS };
        const value: unknown = Reflect.get(saved, 'undated');
        if (value !== undefined && typeof value !== 'boolean') throw new Error('Invalid preferences');
        if (typeof value === 'boolean') values.undated = value;
        return { values, error: null };
    } catch {
        return { values: { ...DEFAULT_SECTIONS }, error: 'Could not read saved section preferences on this device.' };
    }
}
type EntrySelected =
    { type: 'daily'; value: JournalEntry } | { type: 'global'; value: GlobalNote } | { type: 'idea'; value: Idea };
type Selected = EntrySelected | { type: 'task'; value: ServerTask };
type ListItem = Selected & { date: string; title: string; body: string; tags: string[]; group: string };
interface RangeArchivePlan {
    archived: boolean;
    range: { start: string; end: string };
    targets: ArchiveTarget[];
    notes: number;
    tasks: number;
    globals: number;
    undated: number;
    waiting: number;
}
const ITEM_TYPE_ORDER: Record<Selected['type'], number> = { daily: 0, task: 1, idea: 2, global: 3 };

function SortableNoteRow({
    item,
    enabled,
    children,
}: {
    item: ListItem & { type: 'daily' };
    enabled: boolean;
    children: ReactNode;
}) {
    const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
        id: item.value.id,
        disabled: !enabled,
    });
    return (
        <div
            ref={setNodeRef}
            className="wb-sortable-note"
            style={{ transform: CSS.Transform.toString(transform), transition }}
            data-dragging={isDragging || undefined}
        >
            {enabled && (
                <button
                    ref={setActivatorNodeRef}
                    type="button"
                    className="wb-note-drag-handle"
                    {...attributes}
                    {...listeners}
                    aria-label={`Move ${item.title}`}
                    data-tooltip="Drag to reorder notes on this day"
                >
                    <GripVertical size={16} aria-hidden="true" />
                </button>
            )}
            {children}
        </div>
    );
}

function storedNumber(key: string, fallback: number, min: number, max: number) {
    try {
        // Number(null) and Number('') are 0, so a missing or blank value must not reach the clamp.
        const raw = localStorage.getItem(key);
        const value = raw?.trim() ? Number(raw) : NaN;
        return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
    } catch {
        return fallback;
    }
}
function store(key: string, value: string) {
    try {
        localStorage.setItem(key, value);
    } catch {
        /* The current layout still works. */
    }
}
function plainText(markdown: string) {
    return markdown
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/<\/li\s*>\s*(?:<li\b[^>]*>)/gi, ' · ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/(?:\r?\n)[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/g, ' · ')
        .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/, '')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/^\s{0,3}#{1,6}\s+/gm, '')
        .replace(/[*_`>#-]/g, ' ')
        .replaceAll('[', ' ')
        .replaceAll(']', ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
// Matches the styles.css breakpoint where the reader opens over the list instead of beside it.
const readerCoversList = () => window.matchMedia('(max-width: 900px)').matches;
const PREVIEW_LENGTH = 80;
/** The first sentence of a note, capped so list rows stay short. */
function previewText(markdown: string) {
    const text = plainText(markdown);
    const sentence = /^.+?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;
    if (sentence.length <= PREVIEW_LENGTH) return sentence;
    const cut = sentence.slice(0, PREVIEW_LENGTH);
    return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), PREVIEW_LENGTH / 2)).trimEnd()}…`;
}
function shortDate(value: string) {
    if (!value) return 'Global';
    const [year, month, day] = value.slice(0, 10).split('-').map(Number);
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(
        new Date(year, month - 1, day, 12)
    );
}
function monthLabel(value: string) {
    const [year, month] = value.split('-').map(Number);
    return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(
        new Date(year, month - 1, 1, 12)
    );
}
function monthGroup(date: string) {
    return `month:${date.slice(0, 7)}`;
}

function recentCutoff(today: string) {
    const [year, month, day] = today.split('-').map(Number);
    return localDateKey(new Date(year, month - 1, day - 4, 12));
}
function dotClass(item: Selected) {
    if (item.type === 'idea') return 'wb-dot-idea';
    if (item.type === 'global') return 'wb-dot-global';
    const category = item.type === 'daily' ? kindOf(item.value.category) : item.value.category;
    return category === 'home' ? 'wb-dot-home' : 'wb-dot-work';
}
function getSelectedCategory(item: Selected, solutions: Solution[]) {
    if (item.type === 'idea') return solutionName(solutions, item.value.solution) ?? 'Solution';
    if (item.type === 'global') return 'Global';
    const category = item.type === 'daily' ? kindOf(item.value.category) : item.value.category;
    return category === 'home' ? 'Personal' : 'Professional';
}
function solutionName(solutions: Solution[], id: string | null) {
    return id ? (solutions.find((solution) => solution.id === id)?.name ?? id) : null;
}

function ResizeHandle({
    side,
    value,
    min,
    max,
    reset,
    onChange,
    label,
}: {
    side: 'rail' | 'reader';
    value: number;
    min: number;
    max: () => number;
    reset: number;
    onChange: (value: number) => void;
    label: string;
}) {
    const drag = useRef<{ x: number; value: number } | null>(null);
    const move = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!drag.current) return;
        const delta = event.clientX - drag.current.x;
        onChange(Math.min(max(), Math.max(min, drag.current.value + (side === 'rail' ? delta : -delta))));
    };
    return (
        <div
            className="wb-resizer"
            data-side={side}
            role="separator"
            aria-orientation="vertical"
            aria-label={label}
            aria-valuenow={Math.round(value)}
            tabIndex={0}
            data-tooltip="Double-click to reset"
            onDoubleClick={() => onChange(reset)}
            onPointerDown={(event) => {
                if (event.button !== 0) return;
                drag.current = { x: event.clientX, value };
                event.currentTarget.setPointerCapture(event.pointerId);
                event.currentTarget.classList.add('dragging');
            }}
            onPointerMove={move}
            onPointerUp={(event) => {
                move(event);
                drag.current = null;
                event.currentTarget.classList.remove('dragging');
                event.currentTarget.releasePointerCapture(event.pointerId);
            }}
            onPointerCancel={(event) => {
                drag.current = null;
                event.currentTarget.classList.remove('dragging');
            }}
            onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                const delta = event.key === 'ArrowRight' ? 8 : -8;
                onChange(Math.min(max(), Math.max(min, value + (side === 'rail' ? delta : -delta))));
            }}
        />
    );
}
function ColumnHandle({
    name,
    value,
    min,
    max,
    onChange,
}: {
    name: keyof typeof DEFAULT_COLUMNS;
    value: number;
    min: number;
    max: number;
    onChange: (value: number) => void;
}) {
    const drag = useRef<{ x: number; value: number } | null>(null);
    return (
        <span
            className="wb-column-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label={`Resize ${name} column`}
            tabIndex={0}
            data-tooltip="Double-click to reset"
            onDoubleClick={() => onChange(DEFAULT_COLUMNS[name])}
            onPointerDown={(event) => {
                event.stopPropagation();
                drag.current = { x: event.clientX, value };
                event.currentTarget.setPointerCapture(event.pointerId);
                event.currentTarget.classList.add('dragging');
            }}
            onPointerMove={(event) => {
                if (drag.current)
                    onChange(
                        Math.min(
                            max,
                            Math.max(
                                min,
                                drag.current.value + (event.clientX - drag.current.x) * (name === 'tags' ? -1 : 1)
                            )
                        )
                    );
            }}
            onPointerUp={(event) => {
                drag.current = null;
                event.currentTarget.classList.remove('dragging');
                event.currentTarget.releasePointerCapture(event.pointerId);
            }}
            onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                const delta = event.key === 'ArrowRight' ? 8 : -8;
                onChange(Math.min(max, Math.max(min, value + delta * (name === 'tags' ? -1 : 1))));
            }}
        />
    );
}

function ReaderCommentBlock({
    id,
    noteId,
    label,
    comment,
    onSave,
    onRemove,
    anchor,
    sectionExpanded,
    onSectionExpand,
    readOnly = false,
    children,
}: {
    id: string;
    noteId: string;
    label: string;
    comment: NoteComment | undefined;
    onSave: (comment: { id: string; noteId: string; body: string }) => string | null;
    onRemove: (id: string) => string | null;
    anchor: 'heading' | 'edge';
    sectionExpanded?: boolean;
    onSectionExpand?: (expanded: boolean) => void;
    readOnly?: boolean;
    children: ReactNode;
}) {
    const [open, setOpen] = useState(() => Boolean(comment));
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState('');
    const [error, setError] = useState<string | null>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    const hasNote = Boolean(comment);
    const showCard = editing || (open && hasNote && (sectionExpanded ?? true));

    const startEdit = () => {
        setDraft(comment?.body ?? '');
        setError(null);
        setOpen(true);
        setEditing(true);
        onSectionExpand?.(true);
        requestAnimationFrame(() => textareaRef.current?.focus());
    };

    const toggle = () => {
        if (!hasNote) {
            startEdit();
            return;
        }
        if (showCard) {
            setOpen(false);
            setEditing(false);
        } else {
            setOpen(true);
            onSectionExpand?.(true);
        }
    };

    const save = () => {
        const body = draft.trim();
        const result = body ? onSave({ id, noteId, body }) : hasNote ? onRemove(id) : null;
        if (result) {
            setError(result);
            return;
        }
        setError(null);
        setEditing(false);
        setOpen(Boolean(body));
    };

    const remove = () => {
        const result = onRemove(id);
        if (result) {
            setError(result);
            return;
        }
        setError(null);
        setEditing(false);
        setOpen(false);
    };

    return (
        <div className="wb-comment-wrap" data-anchor={anchor}>
            <div className="wb-comment-trigger-row" data-anchor={anchor}>
                {(hasNote || !readOnly) && (
                    <button
                        type="button"
                        className={`wb-comment-toggle ${hasNote ? 'has-note' : ''}`}
                        aria-expanded={showCard}
                        aria-label={hasNote ? `Commentary for ${label}` : `Add commentary for ${label}`}
                        onClick={toggle}
                    >
                        {hasNote ? (
                            <>
                                <span className="wb-comment-dot" aria-hidden="true" />
                                {showCard ? 'Hide note' : 'Note'}
                            </>
                        ) : (
                            '+ Add note'
                        )}
                    </button>
                )}
            </div>
            <div className="wb-comment-grid" data-open={showCard || undefined}>
                <div className="wb-comment-content">{children}</div>
                {showCard && (
                    <aside className="wb-comment-card" aria-label={`Note for ${label}`}>
                        <div className="wb-comment-card-head">
                            <span>Note</span>
                            {!editing && !readOnly && (
                                <button type="button" className="wb-comment-edit-btn" onClick={startEdit}>
                                    Edit
                                </button>
                            )}
                        </div>
                        {editing ? (
                            <>
                                <textarea
                                    ref={textareaRef}
                                    className="wb-comment-textarea"
                                    value={draft}
                                    maxLength={commentLimits.body}
                                    placeholder="Write a note…"
                                    aria-label={`Note for ${label}`}
                                    onChange={(event) => setDraft(event.target.value)}
                                    onKeyDown={(event) => {
                                        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                                            event.preventDefault();
                                            save();
                                        } else if (event.key === 'Escape') {
                                            event.preventDefault();
                                            setEditing(false);
                                            setError(null);
                                        }
                                    }}
                                />
                                {error && <p className="wb-comment-error">{error}</p>}
                                <div className="wb-comment-actions">
                                    {hasNote && (
                                        <button type="button" className="wb-comment-delete-btn" onClick={remove}>
                                            Delete
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className="wb-ghost-button"
                                        onClick={() => {
                                            setEditing(false);
                                            setError(null);
                                        }}
                                    >
                                        Cancel
                                    </button>
                                    <button type="button" className="wb-primary-button" onClick={save}>
                                        Save
                                    </button>
                                </div>
                            </>
                        ) : (
                            comment && <MarkdownNoteBody body={comment.body} className="wb-comment-md markdown-body" />
                        )}
                    </aside>
                )}
            </div>
        </div>
    );
}

function NoteReader({
    selected,
    journal,
    globalNotes,
    comments,
    readOnly,
}: {
    selected: Extract<Selected, { type: 'daily' | 'global' }>;
    journal: ReturnType<typeof useJournalSync>;
    globalNotes: ReturnType<typeof useGlobalNotesSync>;
    comments: ReturnType<typeof useCommentsSync>;
    readOnly: boolean;
}) {
    const note = selected.value;
    const body = note.body;
    const heading = selected.type === 'daily' ? noteHeading(note) : note.title;
    const keys = sectionKeys(body);
    const sectioned = keys.length > 0;
    const [command] = useState<SectionCommand>({ expanded: true, seq: 0 });
    const noteComments = comments.byNote.get(note.id) ?? [];
    const liveIds = new Set((sectioned ? keys : [WHOLE_NOTE]).map((key) => commentaryId(note.id, key)));
    const props = (key: string, label: string) => {
        const id = commentaryId(note.id, key);
        return {
            id,
            label,
            noteId: note.id,
            comment: noteComments.find((comment) => comment.id === id),
            onSave: comments.save,
            onRemove: comments.remove,
            readOnly,
        };
    };
    const saveBody = (next: string) => {
        if (selected.type === 'daily') {
            const entry = selected.value;
            return journal.save({
                id: entry.id,
                entryDate: entry.entryDate,
                title: entry.title,
                body: next,
                tags: entry.tags,
                category: entry.category ?? null,
            });
        }
        const global = selected.value;
        return globalNotes.save({ id: global.id, title: global.title, body: next, tags: global.tags });
    };
    const markdown = (
        <MarkdownNoteBody
            body={body || 'No body text.'}
            className="idea-body journal-body markdown-body"
            sectionCommand={command}
            sectionAside={
                sectioned
                    ? (sectionHeading, content, section) => (
                          <ReaderCommentBlock
                              key={sectionKey(sectionHeading)}
                              {...props(sectionKey(sectionHeading), sectionHeading)}
                              anchor="heading"
                              sectionExpanded={section.expanded}
                              onSectionExpand={section.setExpanded}
                          >
                              {content}
                          </ReaderCommentBlock>
                      )
                    : null
            }
            onBodyChange={readOnly ? undefined : saveBody}
        />
    );
    return (
        <>
            {note.tags.length > 0 && (
                <div className="wb-reader-pills">
                    {note.tags.map((tag) => (
                        <span className="pill-meta" key={tag}>
                            {tag}
                        </span>
                    ))}
                </div>
            )}
            {sectioned ? (
                markdown
            ) : (
                <ReaderCommentBlock {...props(WHOLE_NOTE, heading)} anchor="edge">
                    {markdown}
                </ReaderCommentBlock>
            )}
            <DetachedCommentary
                comments={noteComments.filter((comment) => !liveIds.has(comment.id))}
                onRemove={comments.remove}
            />
        </>
    );
}

interface WorkbenchShellProps {
    route: Route;
    navigate: (route: Route) => void;
    sync: ReturnType<typeof useIdeasSync>;
    journal: ReturnType<typeof useJournalSync>;
    globalNotes: ReturnType<typeof useGlobalNotesSync>;
    comments: ReturnType<typeof useCommentsSync>;
    tasks: ReturnType<typeof useTasksSync>;
    companies: ReturnType<typeof useCompanies>;
    solutionsState: ReturnType<typeof useSolutions>;
    onDraftProtectionChange: (value: boolean) => void;
}
export function WorkbenchShell({
    route,
    navigate,
    sync,
    journal,
    globalNotes,
    comments,
    tasks,
    companies,
    solutionsState,
    onDraftProtectionChange,
}: WorkbenchShellProps) {
    const { resolvedTheme, storageWarning, setPreference } = useTheme();
    const journalOrders = useJournalOrders(journal.ready && journal.waiting === 0);
    const itemArchive = useArchive();
    const isArchived = itemArchive.isArchived;
    const [rangeArchive, setRangeArchive] = useState<RangeArchivePlan | null>(null);
    const noteSensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
    );
    const [space, setSpace] = useState<'home' | 'work'>(() => {
        try {
            return localStorage.getItem(STORAGE.space) === 'home' ? 'home' : 'work';
        } catch {
            return 'work';
        }
    });
    const [view, setView] = useState<View>(() =>
        route.startsWith('/archive/')
            ? 'archive'
            : route === '/ideas' && space === 'home'
              ? 'ideas'
              : route === '/tasks'
                ? 'tasks'
                : 'everything'
    );
    const [selectedTag, setSelectedTag] = useState<string | null>(null);
    const [selectedSolution, setSelectedSolution] = useState<string | null>(null);
    const [companySelection, setCompanySelection] = useState<{ space: 'home' | 'work'; value: string } | null>(null);
    const selectedCompany =
        companySelection?.space === space ? companySelection.value : (companies.server?.defaults[space] ?? '');
    const [managingCompanies, setManagingCompanies] = useState(false);
    const [query, setQuery] = useState('');
    const [selected, setSelected] = useState<Selected | null>(null);
    const [confirmingReaderDeleteId, setConfirmingReaderDeleteId] = useState<string | null>(null);
    const [readerClosed, setReaderClosed] = useState(false);
    const [maximized, setMaximized] = useState(false);
    const [readerMenuOpen, setReaderMenuOpen] = useState(false);
    const [hideDoneIdeas, setHideDoneIdeas] = useState(false);
    const [railOpen, setRailOpen] = useState(false);
    const [railCollapsed, setRailCollapsed] = useState(false);
    const railTooltip = useCollapsedRailTooltip(railCollapsed);
    const [archiveState, setArchiveState] = useState(() => {
        try {
            return { expanded: localStorage.getItem(STORAGE.archiveExpanded) === 'true', error: null as string | null };
        } catch {
            return { expanded: false, error: 'Could not read the saved Archive state on this device.' };
        }
    });
    const [solutionsExpanded, setSolutionsExpanded] = useState(() => {
        try {
            return localStorage.getItem(STORAGE.solutionsExpanded) !== 'false';
        } catch {
            return true;
        }
    });
    const [sectionPreferences, setSectionPreferences] = useState(readSections);
    const setArchiveExpanded = (expanded: boolean) => {
        try {
            localStorage.setItem(STORAGE.archiveExpanded, String(expanded));
            setArchiveState({ expanded, error: null });
        } catch {
            setArchiveState({ expanded, error: 'Could not save the Archive state on this device.' });
        }
    };
    const setSolutionsNavigationExpanded = (expanded: boolean) => {
        try {
            localStorage.setItem(STORAGE.solutionsExpanded, String(expanded));
        } catch {
            setSolutionsExpanded(expanded);
            return;
        }
        setSolutionsExpanded(expanded);
    };
    const updateUndatedPreference = (expanded: boolean) => {
        const values = { ...sectionPreferences.values, undated: expanded };
        try {
            localStorage.setItem(STORAGE.sections, JSON.stringify(values));
            setSectionPreferences({ values, error: null });
        } catch {
            setSectionPreferences({ values, error: 'Could not save section preferences on this device.' });
        }
    };
    const [groupOverrides, setGroupOverrides] = useState<Record<string, boolean>>({});
    const resetFilteredGroupOverrides = () => {
        setGroupOverrides((current) =>
            Object.fromEntries(
                Object.entries(current).filter(([group]) => ['evergreen', 'undated', 'section:undated'].includes(group))
            )
        );
    };
    const [today, setToday] = useState(() => localDateKey());
    const [dateRange, setDateRange] = useState<DateRange | null>(() => {
        const date = localDateKey();
        return { start: date, end: date, anchor: date };
    });
    const [showPreviews, setShowPreviews] = useState(false);
    const [editing, setEditing] = useState<EntryTarget | null>(null);
    const [taskActionError, setTaskActionError] = useState<string | null>(null);
    const [managingSolutions, setManagingSolutions] = useState(false);
    const [showShortcuts, setShowShortcuts] = useState(false);
    const [selectingSteps, setSelectingSteps] = useState<{
        source: ServerTask;
        edits: { title: string; body: string; taskDate: string | null };
    } | null>(null);
    const [splitEditing, setSplitEditing] = useState<EntryTarget | null>(null);
    const [recoveryId, setRecoveryId] = useState<string | null>(null);
    const recovery = tasks.conflicts.find((item) => item.mutationId === recoveryId);
    const editorProtection = useRef(false);
    const splitProtection = useRef(false);
    const setEditorProtection = useCallback(
        (value: boolean) => {
            editorProtection.current = value;
            onDraftProtectionChange(value || splitProtection.current);
        },
        [onDraftProtectionChange]
    );
    const setSplitProtection = useCallback(
        (value: boolean) => {
            splitProtection.current = value;
            onDraftProtectionChange(value || editorProtection.current);
        },
        [onDraftProtectionChange]
    );
    const [refreshing, setRefreshing] = useState(false);
    const [railWidth, setRailWidth] = useState(() => storedNumber(STORAGE.rail, 212, 160, 340));
    const [readerWidth, setReaderWidth] = useState(() =>
        storedNumber(STORAGE.reader, 500, 320, Math.max(320, innerWidth - 520))
    );
    const [readerFontSize, setReaderFontSize] = useState(() =>
        storedNumber(STORAGE.readerFontSize, READER_FONT_DEFAULT, READER_FONT_MIN, READER_FONT_MAX)
    );
    const [columns, setColumns] = useState(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(STORAGE.columns) ?? '{}') as Partial<typeof DEFAULT_COLUMNS>;
            if (saved.title === OLD_DEFAULT_TITLE) delete saved.title;
            return { ...DEFAULT_COLUMNS, ...saved };
        } catch {
            return DEFAULT_COLUMNS;
        }
    });
    const [hideCompleted, setHideCompleted] = useState(() => {
        try {
            return localStorage.getItem(STORAGE.completed) !== 'false';
        } catch {
            return true;
        }
    });
    const listRef = useRef<HTMLDivElement>(null);
    const readerRef = useRef<HTMLElement>(null);
    const checklistProgress =
        selected?.type === 'task' ? countMarkdownTasks(selected.value.body) : { checked: 0, total: 0 };
    useSearchHighlight(listRef, query, '.wb-list-row, .wb-task-row');
    useSearchHighlight(readerRef, query, '.wb-reader-body');
    useEffect(() => {
        let timer: number;
        const update = () => {
            const now = new Date();
            setToday(localDateKey(now));
            const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
            window.clearTimeout(timer);
            timer = window.setTimeout(update, midnight.getTime() - now.getTime() + 100);
        };
        update();
        document.addEventListener('visibilitychange', update);
        return () => {
            window.clearTimeout(timer);
            document.removeEventListener('visibilitychange', update);
        };
    }, []);
    useEffect(() => store(STORAGE.rail, String(Math.round(railWidth))), [railWidth]);
    useEffect(() => store(STORAGE.reader, String(Math.round(readerWidth))), [readerWidth]);
    useEffect(() => store(STORAGE.readerFontSize, String(readerFontSize)), [readerFontSize]);
    useEffect(() => store(STORAGE.columns, JSON.stringify(columns)), [columns]);
    useEffect(() => store(STORAGE.completed, String(hideCompleted)), [hideCompleted]);
    useEffect(() => store(STORAGE.space, space), [space]);
    useEffect(() => {
        if (space === 'work' && route === '/ideas') navigate('/notes');
    }, [space, route, navigate]);
    const [shownRoute, setShownRoute] = useState(route);
    if (shownRoute !== route) {
        setShownRoute(route);
        const routeView: View = route.startsWith('/archive/')
            ? 'archive'
            : route === '/tasks'
              ? view === 'undated'
                  ? 'undated'
                  : 'tasks'
              : route === '/ideas'
                ? 'ideas'
                : ['everything', 'daily', 'global', 'pinned'].includes(view)
                  ? view
                  : 'everything';
        setView(routeView);
        setSelectedTag(null);
        setRailOpen(false);
        if (route === '/tasks' || route.startsWith('/archive/') || view === 'tasks' || view === 'undated') {
            setSelected(null);
            setReaderClosed(false);
            setMaximized(false);
        }
    }
    useEffect(() => {
        if (!selected) return;
        const current =
            selected.type === 'daily'
                ? journal.entries.find((item) => item.id === selected.value.id)
                : selected.type === 'global'
                  ? globalNotes.notes.find((item) => item.id === selected.value.id)
                  : selected.type === 'idea'
                    ? sync.ideas.find((item) => item.id === selected.value.id)
                    : tasks.tasks.find((item) => item.id === selected.value.id);
        if (!current) {
            const timer = window.setTimeout(() => setSelected(null), 0);
            return () => window.clearTimeout(timer);
        }
        if (current === selected.value) return;
        const timer = window.setTimeout(() => setSelected({ type: selected.type, value: current } as Selected), 0);
        return () => window.clearTimeout(timer);
    }, [journal.entries, globalNotes.notes, sync.ideas, tasks.tasks, selected]);

    // Until the first sync lands, an empty list means "not fetched yet", so no empty state is shown.
    const archiveCategory =
        view === 'archive'
            ? route.endsWith('/notes')
                ? 'notes'
                : route.endsWith('/tasks')
                  ? 'tasks'
                  : 'solutions'
            : null;
    const taskView = view === 'tasks' || view === 'undated' || archiveCategory === 'tasks';
    // If the archive list can't load, its error shows and the main views carry on without it.
    const archiveLoaded = itemArchive.ready || Boolean(itemArchive.error);
    const listReady =
        view === 'ideas' || (archiveCategory === 'solutions' && space === 'home')
            ? sync.ready
            : archiveCategory === 'tasks'
              ? tasks.ready && archiveLoaded
              : journal.ready && globalNotes.ready && (view !== 'everything' || tasks.ready) && archiveLoaded;
    const activeIdeas = sync.ideas.filter((idea) => !idea.archived);
    const archivedIdeas = sync.ideas.filter((idea) => idea.archived);
    const spaceEntries = journal.entries.filter((entry) => kindOf(entry.category) === space);
    const activeEntries = spaceEntries.filter((entry) => !isArchived('journal', entry.id));
    const archivedEntries = spaceEntries.filter((entry) => isArchived('journal', entry.id));
    const allSpaceTasks = tasks.tasks.filter((task) => task.category === space);
    const spaceTasks = allSpaceTasks.filter((task) => !isArchived('task', task.id));
    const archivedTasks = allSpaceTasks.filter((task) => isArchived('task', task.id));
    const tags = Array.from(
        new Set(
            archiveCategory === 'notes'
                ? archivedEntries.flatMap((entry) => entry.tags)
                : [
                      ...activeEntries.flatMap((entry) => entry.tags),
                      ...globalNotes.notes.flatMap((note) => note.tags),
                      ...(space === 'home' ? activeIdeas.flatMap((idea) => idea.tags) : []),
                  ]
        )
    ).sort((a, b) => a.localeCompare(b));
    // Every tag used anywhere except archived notes, for suggestions in the editor; same-name tags differing only in
    // case appear once.
    const knownTags = useMemo(() => {
        const byKey = new Map<string, string>();
        for (const tag of [
            ...journal.entries.filter((entry) => !isArchived('journal', entry.id)).flatMap((entry) => entry.tags),
            ...globalNotes.notes.flatMap((note) => note.tags),
            ...sync.ideas.flatMap((idea) => idea.tags),
        ])
            if (!byKey.has(tag.toLocaleLowerCase())) byKey.set(tag.toLocaleLowerCase(), tag);
        return [...byKey.values()].sort((a, b) => a.localeCompare(b));
    }, [journal.entries, globalNotes.notes, sync.ideas, isArchived]);
    const solutionGroups = (() => {
        const counts = new Map<string, number>();
        for (const idea of activeIdeas) {
            const key = idea.solution ?? '__none__';
            counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        return [...counts.entries()]
            .map(([id, count]) => ({
                id,
                name: id === '__none__' ? 'Unassigned' : (solutionName(solutionsState.solutions, id) ?? id),
                count,
            }))
            .sort((a, b) => a.name.localeCompare(b.name));
    })();
    const doneTaskCount = spaceTasks.filter(
        (task) => task.completed && (view !== 'undated' || task.taskDate === null)
    ).length;
    const doneIdeaCount = activeIdeas.filter(
        (idea) =>
            idea.status === 'done' &&
            (!selectedSolution ||
                (selectedSolution === '__none__' ? idea.solution === null : idea.solution === selectedSolution)) &&
            (!selectedTag || idea.tags.some((tag) => tag.toLocaleLowerCase() === selectedTag.toLocaleLowerCase())) &&
            (!query.trim() ||
                `${idea.title} ${idea.body} ${idea.tags.join(' ')}`
                    .toLocaleLowerCase()
                    .includes(query.trim().toLocaleLowerCase()))
    ).length;
    const title =
        view === 'ideas' && selectedSolution
            ? (solutionGroups.find((item) => item.id === selectedSolution)?.name ?? 'Solutions')
            : (
                  {
                      everything: 'Everything',
                      daily: 'Daily Notes',
                      ideas: 'Solutions',
                      archive: `Archived ${route.endsWith('/notes') ? 'Notes' : route.endsWith('/tasks') ? 'Tasks' : 'Solutions'}`,
                      tasks: 'Tasks',
                      undated: 'No date',
                      global: 'Global Notes',
                      pinned: 'Pinned',
                  } as const
              )[view];
    const chooseView = (next: View, solutionId: string | null = null) => {
        if (editorProtection.current || splitProtection.current) return;
        setView(next);
        if (next !== view || solutionId !== selectedSolution) {
            setSelected(null);
            setReaderClosed(false);
            setMaximized(false);
        }
        setSelectedSolution(solutionId);
        setSelectedTag(null);
        setQuery('');
        resetFilteredGroupOverrides();
        setRailOpen(false);
        navigate(
            next === 'tasks' || next === 'undated'
                ? '/tasks'
                : next === 'archive'
                  ? '/archive/solutions'
                  : next === 'ideas'
                    ? '/ideas'
                    : '/notes'
        );
    };
    const chooseArchiveCategory = (category: 'notes' | 'tasks' | 'solutions') => {
        if (editorProtection.current || splitProtection.current) return;
        if (category === 'solutions') setArchiveExpanded(true);
        setView('archive');
        setSelected(null);
        setReaderClosed(false);
        setMaximized(false);
        setSelectedTag(null);
        setQuery('');
        resetFilteredGroupOverrides();
        setRailOpen(false);
        navigate(`/archive/${category}`);
    };
    const changeSpace = (value: 'home' | 'work') => {
        if (editorProtection.current || splitProtection.current) return;
        if (value === space) return;
        setCompanySelection(null);
        setSpace(value);
        setSelected(null);
        setReaderClosed(false);
        setMaximized(false);
        setConfirmingReaderDeleteId(null);
        setSelectedTag(null);
        resetFilteredGroupOverrides();
        if (value === 'work' && (view === 'ideas' || view === 'pinned')) chooseView('everything');
    };
    const matchingItems: ListItem[] = (() => {
        const notes = (
            view === 'everything' || view === 'daily'
                ? activeEntries
                : archiveCategory === 'notes'
                  ? archivedEntries
                  : []
        ).map((entry): ListItem => ({
            type: 'daily',
            value: entry,
            date: entry.entryDate,
            title: noteHeading(entry),
            body: entry.body,
            tags: entry.tags,
            group: monthGroup(entry.entryDate),
        }));
        const globals =
            view === 'everything' || view === 'global'
                ? globalNotes.notes.map((note): ListItem => ({
                      type: 'global',
                      value: note,
                      date: '',
                      title: note.title,
                      body: note.body,
                      tags: note.tags,
                      group: 'evergreen',
                  }))
                : [];
        const ideas =
            space === 'home' &&
            (view === 'everything' ||
                view === 'ideas' ||
                (view === 'archive' && route.endsWith('/solutions')) ||
                view === 'pinned')
                ? (view === 'archive' ? archivedIdeas : activeIdeas)
                      .filter(
                          (idea) =>
                              (view !== 'pinned' || idea.pinned) &&
                              (view !== 'ideas' || !hideDoneIdeas || idea.status !== 'done') &&
                              (view !== 'ideas' ||
                                  !selectedSolution ||
                                  (selectedSolution === '__none__'
                                      ? idea.solution === null
                                      : idea.solution === selectedSolution))
                      )
                      .map((idea): ListItem => {
                          const date = localDateKey(new Date(idea.updatedAt));
                          return {
                              type: 'idea',
                              value: idea,
                              date,
                              title: idea.title,
                              body: idea.body,
                              tags: idea.tags,
                              group:
                                  view === 'archive'
                                      ? `archive:${idea.solution ?? ''}`
                                      : idea.pinned
                                        ? 'evergreen'
                                        : monthGroup(date),
                          };
                      })
                : [];
        const taskItems =
            view === 'everything'
                ? spaceTasks
                      .filter((task) => !hideCompleted || !task.completed)
                      .map((task): ListItem => ({
                          type: 'task',
                          value: task,
                          date: task.taskDate ?? '',
                          title: task.title,
                          body: task.body,
                          tags: [],
                          group: task.taskDate ? monthGroup(task.taskDate) : 'undated',
                      }))
                : [];
        const needle = query.trim().toLocaleLowerCase();
        const sorted = [...globals, ...ideas, ...notes, ...taskItems]
            .filter(
                (item) =>
                    (!selectedCompany ||
                        (item.type !== 'daily' && item.type !== 'task') ||
                        companies.companyFor(item.type === 'daily' ? 'journal' : 'task', item.value.id) ===
                            selectedCompany) &&
                    (!selectedTag ||
                        item.tags.some((tag) => tag.toLocaleLowerCase() === selectedTag.toLocaleLowerCase())) &&
                    (!needle ||
                        `${item.title} ${item.body} ${item.tags.join(' ')}`.toLocaleLowerCase().includes(needle))
            )
            .sort(
                (a, b) =>
                    b.group.localeCompare(a.group) ||
                    (a.type === 'global' ? 0 : 1) - (b.type === 'global' ? 0 : 1) ||
                    b.date.localeCompare(a.date) ||
                    (view === 'everything' ? ITEM_TYPE_ORDER[a.type] - ITEM_TYPE_ORDER[b.type] : 0) ||
                    b.value.updatedAt.localeCompare(a.value.updatedAt)
            );
        const dates = new Set(sorted.filter((item) => item.type === 'daily').map((item) => item.date));
        for (const date of dates) {
            const order = journalOrders.orders.get(`${date}:${space}`);
            if (!order) continue;
            const ranks = new Map(order.orderedIds.map((id, index) => [id, index]));
            const sameDay = sorted
                .filter((item) => item.type === 'daily' && item.date === date)
                .sort((a, b) => (ranks.get(a.value.id) ?? Infinity) - (ranks.get(b.value.id) ?? Infinity));
            let index = 0;
            sorted.forEach((item, position) => {
                if (item.type === 'daily' && item.date === date) sorted[position] = sameDay[index++];
            });
        }
        return sorted;
    })();
    const matchesDate = (date: string | null) =>
        !date || !dateRange || (date >= dateRange.start && date <= dateRange.end);
    const datedItems = matchingItems.filter((item) => matchesDate(item.date));
    const searchExpands = Boolean(query.trim() || selectedTag);
    const sectionExpanded = groupOverrides['section:undated'] ?? sectionPreferences.values.undated;
    const archiveItemVisible = useCallback(
        (item: ListItem) =>
            archiveCategory !== 'solutions' || (groupOverrides[item.group] ?? Boolean(searchExpands || dateRange)),
        [archiveCategory, groupOverrides, searchExpands, dateRange]
    );
    const taskUndatedExpanded = view === 'undated' || sectionExpanded;
    const toggleUndatedSection = (expanded: boolean) => {
        updateUndatedPreference(expanded);
        setGroupOverrides((current) => ({ ...current, 'section:undated': expanded }));
        if (!expanded && view === 'tasks' && selected?.type === 'task' && !selected.value.taskDate) {
            setSelected(null);
            setReaderClosed(true);
        }
    };
    useEffect(() => {
        if (taskView || selected || readerClosed || datedItems.length === 0 || readerCoversList()) return;
        const shown = datedItems.filter(archiveItemVisible);
        const first = shown.find((item) => item.type === 'daily') ?? shown[0];
        if (!first) return;
        const timer = window.setTimeout(() => setSelected(first), 0);
        return () => window.clearTimeout(timer);
    }, [taskView, selected, readerClosed, datedItems, archiveItemVisible]);
    const groups = (() => {
        const map = new Map<string, ListItem[]>();
        for (const item of datedItems) map.set(item.group, [...(map.get(item.group) ?? []), item]);
        if (archiveCategory === 'solutions') {
            return [...map.entries()].sort(([a], [b]) =>
                (solutionName(solutionsState.solutions, a.slice(8)) ?? 'Unassigned').localeCompare(
                    solutionName(solutionsState.solutions, b.slice(8)) ?? 'Unassigned'
                )
            );
        }
        return [...map.entries()].sort(([a], [b]) =>
            a === 'evergreen' ? -1 : b === 'evergreen' ? 1 : b.localeCompare(a)
        );
    })();
    const matchingTasks = (archiveCategory === 'tasks' ? archivedTasks : spaceTasks).filter(
        (task) =>
            (!selectedCompany || companies.companyFor('task', task.id) === selectedCompany) &&
            (archiveCategory === 'tasks' || !hideCompleted || !task.completed) &&
            (view !== 'undated' || task.taskDate === null) &&
            !selectedTag &&
            (!query.trim() ||
                `${task.title} ${task.body}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    );
    const visibleTasks = matchingTasks.filter((task) => matchesDate(task.taskDate));
    const cutoff = recentCutoff(today);
    const dateCounts = new Map<string, number>();
    const dates = taskView ? matchingTasks.map((task) => task.taskDate) : matchingItems.map((item) => item.date);
    for (const date of dates) {
        if (date) dateCounts.set(date, (dateCounts.get(date) ?? 0) + 1);
    }
    const rangePlan = ((): RangeArchivePlan | null => {
        if (!dateRange) return null;
        const archived =
            view === 'everything' || view === 'daily' || view === 'tasks'
                ? true
                : archiveCategory === 'notes' || archiveCategory === 'tasks'
                  ? false
                  : null;
        if (archived === null) return null;
        const plan: RangeArchivePlan = {
            archived,
            range: dateRange,
            targets: [],
            notes: 0,
            tasks: 0,
            globals: 0,
            undated: 0,
            waiting: 0,
        };
        const items: Selected[] = taskView ? visibleTasks.map((task) => ({ type: 'task', value: task })) : datedItems;
        for (const item of items) {
            if (item.type === 'global') plan.globals++;
            else if (item.type === 'task' && !item.value.taskDate) plan.undated++;
            else if (item.type === 'daily' || item.type === 'task') {
                const kind = item.type === 'daily' ? 'journal' : 'task';
                const version = (kind === 'journal' ? journal.versions : tasks.versions).get(item.value.id);
                if (archived && version === undefined) {
                    plan.waiting++;
                    continue;
                }
                plan.targets.push({ itemKind: kind, itemId: item.value.id, expectedVersion: version ?? 1 });
                if (kind === 'journal') plan.notes++;
                else plan.tasks++;
            }
        }
        // Hide done only affects the display; completed tasks in range are still archived.
        const needle = query.trim().toLocaleLowerCase();
        if (archived && hideCompleted && view !== 'daily' && !selectedTag) {
            const included = new Set(plan.targets.filter((t) => t.itemKind === 'task').map((t) => t.itemId));
            for (const task of spaceTasks) {
                if (
                    !task.completed ||
                    included.has(task.id) ||
                    task.taskDate === null ||
                    task.taskDate < dateRange.start ||
                    task.taskDate > dateRange.end ||
                    (selectedCompany && companies.companyFor('task', task.id) !== selectedCompany) ||
                    (needle && !`${task.title} ${task.body}`.toLocaleLowerCase().includes(needle))
                )
                    continue;
                const version = tasks.versions.get(task.id);
                if (version === undefined) {
                    plan.waiting++;
                    continue;
                }
                plan.targets.push({ itemKind: 'task', itemId: task.id, expectedVersion: version });
                plan.tasks++;
            }
        }
        return plan;
    })();
    const applyArchive = async (items: ArchiveTarget[], archived: boolean) => {
        const { result, error } = await itemArchive.setArchived(items, archived);
        if (error) {
            setTaskActionError(error);
            return null;
        }
        setTaskActionError(null);
        const skipped = result?.results.filter((item) => item.outcome === 'skipped').length ?? 0;
        if (skipped)
            setTaskActionError(
                `${skipped} ${skipped === 1 ? 'item' : 'items'} changed elsewhere and ${skipped === 1 ? 'was' : 'were'} not archived. Try again.`
            );
        return result;
    };
    const archiveSelected = async (item: Selected) => {
        if (item.type !== 'daily' && item.type !== 'task') return;
        const kind = item.type === 'daily' ? 'journal' : 'task';
        const archived = !isArchived(kind, item.value.id);
        const version = (kind === 'journal' ? journal.versions : tasks.versions).get(item.value.id);
        if (archived && version === undefined) {
            setTaskActionError('This item is waiting to sync. Try again once it has saved.');
            return;
        }
        const result = await applyArchive(
            [{ itemKind: kind, itemId: item.value.id, expectedVersion: version ?? 1 }],
            archived
        );
        if (result?.results.some((entry) => entry.outcome === 'archived' || entry.outcome === 'restored')) {
            setSelected(null);
            setReaderClosed(false);
        }
    };
    const selectDate = (date: string, extend: boolean) => {
        setDateRange((current) => {
            const anchor = extend && current ? current.anchor : date;
            return { anchor, start: anchor < date ? anchor : date, end: anchor > date ? anchor : date };
        });
        resetFilteredGroupOverrides();
    };
    useEffect(() => {
        if (!selected || !listReady || (taskView && !tasks.ready)) return;
        if (
            selected.type === 'task' &&
            hideCompleted &&
            spaceTasks.some(
                (task) =>
                    task.id === selected.value.id &&
                    task.completed &&
                    (!task.taskDate ||
                        !dateRange ||
                        (task.taskDate >= dateRange.start && task.taskDate <= dateRange.end))
            )
        )
            return;
        const included = taskView
            ? selected.type === 'task' &&
              visibleTasks.some(
                  (task) => task.id === selected.value.id && (task.taskDate !== null || taskUndatedExpanded)
              )
            : datedItems.some(
                  (item) =>
                      item.type === selected.type && item.value.id === selected.value.id && archiveItemVisible(item)
              );
        if (!included) {
            const timer = window.setTimeout(() => setSelected(null), 0);
            return () => window.clearTimeout(timer);
        }
    }, [
        selected,
        listReady,
        tasks.ready,
        taskView,
        visibleTasks,
        datedItems,
        hideCompleted,
        spaceTasks,
        dateRange,
        taskUndatedExpanded,
        archiveItemVisible,
    ]);
    useEffect(() => {
        if (!taskView || selected || readerClosed || visibleTasks.length === 0 || readerCoversList()) return;
        const first = visibleTasks.find((task) => task.taskDate !== null || taskUndatedExpanded);
        if (!first) return;
        const timer = window.setTimeout(() => setSelected({ type: 'task', value: first }), 0);
        return () => window.clearTimeout(timer);
    }, [taskView, selected, readerClosed, visibleTasks, taskUndatedExpanded]);
    const notice =
        taskActionError ??
        journalOrders.error ??
        sync.notice ??
        journal.notice ??
        globalNotes.notice ??
        comments.notice ??
        tasks.notice ??
        archiveState.error ??
        itemArchive.error ??
        sectionPreferences.error ??
        storageWarning;
    const clearNotice = () => {
        setTaskActionError(null);
        journalOrders.clearError();
        sync.clearNotice();
        journal.clearNotice();
        globalNotes.clearNotice();
        comments.clearNotice();
        tasks.clearNotice();
        setArchiveState((current) => ({ ...current, error: null }));
        setSectionPreferences((current) => ({ ...current, error: null }));
    };
    const syncError =
        sync.syncError ??
        journal.syncError ??
        journalOrders.error ??
        globalNotes.syncError ??
        comments.syncError ??
        tasks.syncError ??
        companies.error ??
        companies.conflicts[0]?.conflict;
    const refreshAll = async () => {
        if (refreshing) return;
        setRefreshing(true);
        try {
            await Promise.all([
                sync.refresh(),
                journal.refresh(),
                journalOrders.refresh(),
                globalNotes.refresh(),
                comments.refresh(),
                tasks.refresh(),
                companies.refresh(),
                itemArchive.refresh(),
                solutionsState.refresh(),
            ]);
        } finally {
            setRefreshing(false);
        }
    };
    function newId(): string {
        if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
        const bytes = new Uint8Array(16);
        crypto.getRandomValues(bytes);
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }

    const defaultSolution =
        view === 'ideas' && selectedSolution && selectedSolution !== '__none__' ? selectedSolution : null;
    const newEntry = (type: EntryType, extra: Partial<Extract<EntryTarget, { mode: 'new' }>> = {}): EntryTarget => ({
        mode: 'new',
        type,
        id: newId(),
        date: localDateKey(),
        global: type === 'note' && view === 'global',
        defaultSolution,
        ...extra,
    });
    const openNew = () =>
        setEditing(
            newEntry(
                view === 'tasks' || view === 'undated' || (view === 'archive' && route.endsWith('/tasks'))
                    ? 'task'
                    : view === 'ideas' ||
                        (view === 'archive' && route.endsWith('/solutions') && space === 'home') ||
                        view === 'pinned'
                      ? 'solution'
                      : 'note',
                { chooseType: view === 'everything', ...(view === 'undated' ? { date: null } : {}) }
            )
        );
    const itemLocked = (item: Selected | null) =>
        item?.type === 'daily'
            ? isArchived('journal', item.value.id)
            : item?.type === 'task'
              ? isArchived('task', item.value.id)
              : false;
    const openEdit = (item: Selected) => {
        if (itemLocked(item)) {
            setTaskActionError('Restore this item to change it.');
            return;
        }
        openEditor(item);
    };
    const openEditor = (item: Selected) =>
        setEditing(
            item.type === 'idea'
                ? { mode: 'edit', type: 'solution', idea: item.value }
                : item.type === 'task'
                  ? { mode: 'edit', type: 'task', task: item.value }
                  : {
                        mode: 'edit',
                        type: 'note',
                        id: item.value.id,
                        date: item.type === 'daily' ? item.value.entryDate : localDateKey(),
                        global: item.type === 'global',
                        note: {
                            title: item.value.title,
                            body: item.value.body,
                            tags: item.value.tags,
                        },
                    }
        );
    useEffect(() => {
        const handleShortcut = (event: KeyboardEvent) => {
            const direction = shortcutRowDirection(event);
            if (direction) {
                const rows = Array.from(
                    listRef.current?.querySelectorAll<HTMLElement>('.wb-list-row, .wb-task-row') ?? []
                ).filter((row) => row.getClientRects().length > 0);
                if (!rows.length) return;
                const current = rows.findIndex((row) => row.hasAttribute('data-selected'));
                const index =
                    current < 0
                        ? direction === 1
                            ? 0
                            : rows.length - 1
                        : Math.max(0, Math.min(rows.length - 1, current + direction));
                const row = rows[index];
                const select = row.querySelector<HTMLButtonElement>('.wb-list-select, .wb-task-select');
                if (!select) return;
                event.preventDefault();
                select.click();
                select.focus({ preventScroll: true });
                row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                return;
            }
            const target = shortcutView(event);
            if (target) {
                event.preventDefault();
                chooseView(target === 'ideas' && space === 'work' ? 'everything' : target);
                return;
            }
            if (event.defaultPrevented || event.repeat || event.metaKey) return;
            if (!event.altKey || !event.shiftKey || event.ctrlKey) return;
            if (document.querySelector('dialog[open], [role="dialog"]:not([hidden])')) return;
            if (
                event.target instanceof Element &&
                event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
            )
                return;
            const key = event.key.toLowerCase();
            if (!['p', 't', 'n', '?'].includes(key)) return;
            event.preventDefault();
            if (key === 'p') changeSpace(space === 'home' ? 'work' : 'home');
            else if (key === 't') setPreference(resolvedTheme === 'light' ? 'midnight' : 'light');
            else if (key === 'n') openNew();
            else setShowShortcuts(true);
        };
        window.addEventListener('keydown', handleShortcut);
        return () => window.removeEventListener('keydown', handleShortcut);
    });
    const toggleTask = (task: ServerTask) => {
        if (isArchived('task', task.id)) {
            setTaskActionError('Restore this task to change it.');
            return;
        }
        const completed = !task.completed;
        let body: string;
        try {
            body = setAllMarkdownTasks(task.body, completed);
        } catch (error) {
            setTaskActionError(
                error instanceof Error
                    ? `Could not update task steps: ${error.message}`
                    : 'Could not update task steps.'
            );
            return;
        }
        setTaskActionError(null);
        if (body !== task.body) {
            const error = tasks.save({
                id: task.id,
                taskDate: task.taskDate,
                category: task.category,
                title: task.title,
                body,
            });
            if (error) return;
        }
        if (tasks.complete(task, completed)) return;
        setSelected((current) =>
            current?.type === 'task' && current.value.id === task.id
                ? { type: 'task', value: { ...current.value, body, completed } }
                : current
        );
    };
    const editingNoteId = editing?.type === 'note' && editing.mode === 'edit' ? editing.id : undefined;
    const currentNote = editingNoteId ? activeEntries.find((entry) => entry.id === editingNoteId) : undefined;
    const currentGlobal = editingNoteId ? globalNotes.notes.find((note) => note.id === editingNoteId) : undefined;
    const saveNote = (input: NoteSaveInput) => {
        if (!editing || !('id' in editing)) return 'This note is no longer available.';
        const id = editing.id;
        if (input.kind === 'global') {
            const error = globalNotes.save({ id, title: input.title, body: input.body, tags: input.tags });
            return error ?? (currentNote ? journal.remove(id, currentNote.entryDate) : null);
        }
        const error = journal.save({
            id,
            entryDate: input.entryDate,
            title: input.title,
            body: input.body,
            tags: input.tags,
            category: input.kind === 'home' ? 'home' : 'work',
        });
        return error ?? (currentGlobal ? globalNotes.remove(id) : null);
    };
    const saveIdea = (input: IdeaInput) => {
        const now = new Date().toISOString();
        const current =
            editing?.mode === 'edit' && editing.type === 'solution'
                ? sync.ideas.find((idea) => idea.id === editing.idea.id)
                : undefined;
        return current
            ? sync.update({ ...current, ...input, updatedAt: now })
            : sync.create({
                  id: newId(),
                  ...input,
                  createdAt: now,
                  updatedAt: now,
                  pinned: false,
                  archived: false,
              });
    };
    const updateIdea = (idea: Idea, update: Partial<Pick<Idea, 'pinned' | 'archived' | 'body' | 'status'>>) =>
        sync.update({ ...idea, ...update, updatedAt: new Date().toISOString() });
    const editingKey = (target: EntryTarget) =>
        target.mode === 'new'
            ? target.id
            : target.type === 'task'
              ? target.task.id
              : target.type === 'solution'
                ? target.idea.id
                : target.id;
    // Edited entries keep one draft slot each. EntryDialog keys new entries by space.
    const draftKey = (target: EntryTarget) => (target.mode === 'new' ? 'new' : `edit:${editingKey(target)}`);
    const entryDetails = (target: EntryTarget) => {
        if (target.mode === 'new') return undefined;
        if (target.type === 'solution') return { createdAt: target.idea.createdAt, updatedAt: target.idea.updatedAt };
        if (target.type === 'task') return { createdAt: target.task.createdAt, updatedAt: target.task.updatedAt };
        const entry = journal.entries.find((item) => item.id === target.id);
        if (entry) return { createdAt: entry.createdAt, updatedAt: entry.updatedAt };
        const note = globalNotes.notes.find((item) => item.id === target.id);
        return note ? { updatedAt: note.updatedAt } : undefined;
    };
    const [saveToast, setSaveToast] = useState<{ text: string; queued: boolean; seq: number } | null>(null);
    useEffect(() => {
        if (!saveToast) return;
        const timer = window.setTimeout(() => setSaveToast(null), saveToast.queued ? 5000 : 2200);
        return () => window.clearTimeout(timer);
    }, [saveToast]);
    // Confirms a save; when the server can't be reached the change waits on this device and the toast says so.
    const announceSave = (error: string | null) => {
        if (error) return error;
        const status = worstStatus(
            sync.status,
            journal.status,
            journalOrders.status,
            globalNotes.status,
            comments.status,
            tasks.status,
            companies.status
        );
        const queued = !navigator.onLine || status === 'offline' || status === 'paused';
        setSaveToast((current) => ({
            text: queued ? 'Saved on this device · will sync when connected' : 'Saved',
            queued,
            seq: (current?.seq ?? 0) + 1,
        }));
        return null;
    };
    const deleteEditing = () => {
        if (editing?.mode !== 'edit') return null;
        if (editing.type === 'solution') return sync.remove(editing.idea.id);
        if (editing.type === 'task') {
            const current = tasks.tasks.find((task) => task.id === editing.task.id);
            return current ? tasks.remove(current) : 'This task is no longer available.';
        }
        return currentGlobal
            ? globalNotes.remove(editing.id)
            : journal.remove(editing.id, currentNote?.entryDate ?? editing.date);
    };
    const deleteSelected = () => {
        if (!selected) return;
        const error =
            selected.type === 'daily'
                ? journal.remove(selected.value.id, selected.value.entryDate)
                : selected.type === 'global'
                  ? globalNotes.remove(selected.value.id)
                  : selected.type === 'idea'
                    ? sync.remove(selected.value.id)
                    : tasks.remove(selected.value);
        if (error) return;
        setSelected(null);
        setReaderClosed(true);
        setMaximized(false);
    };
    const styles = {
        '--wb-reader-width': `${readerWidth}px`,
        '--wb-col-date': `${columns.date}px`,
        '--wb-col-title': `${columns.title}px`,
        '--wb-col-type': `${columns.type}px`,
        '--wb-col-tags': `${columns.tags}px`,
        '--wb-rail-width': `${railWidth}px`,
    } as CSSProperties;
    return (
        <div className="wb-shell" style={styles} data-rail-collapsed={railCollapsed || undefined}>
            {railOpen && (
                <button
                    className="wb-rail-backdrop"
                    type="button"
                    aria-label="Close navigation"
                    onClick={() => setRailOpen(false)}
                />
            )}
            <aside
                className="wb-rail"
                data-open={railOpen || undefined}
                data-collapsed={railCollapsed || undefined}
                aria-label="Workbench navigation"
                onMouseOver={railTooltip.onMouseOver}
                onMouseOut={railTooltip.onMouseOut}
                onFocus={railTooltip.onFocus}
                onBlur={railTooltip.onBlur}
                onClick={railTooltip.dismiss}
            >
                <div className="wb-brand-row">
                    <div className="wb-brand">
                        <img src={THEME_ICONS[resolvedTheme]} alt="" />
                        <span>The Workbench</span>
                    </div>
                    <SelectField
                        ariaLabel="Space"
                        className="wb-space-select"
                        icon={space === 'home' ? House : Briefcase}
                        minPanelWidth={120}
                        value={space}
                        options={[
                            { value: 'home', label: 'Personal', icon: House },
                            { value: 'work', label: 'Professional', icon: Briefcase },
                        ]}
                        onChange={(value) => {
                            if (value !== 'home' && value !== 'work') return;
                            changeSpace(value);
                        }}
                    />
                    <button
                        type="button"
                        className="wb-icon-button wb-rail-toggle"
                        aria-label={railCollapsed ? 'Expand navigation' : 'Collapse navigation'}
                        aria-expanded={!railCollapsed}
                        data-tooltip={railCollapsed ? 'Expand navigation' : 'Collapse navigation'}
                        data-tooltip-pos="top-left"
                        onClick={() => setRailCollapsed((current) => !current)}
                    >
                        {railCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
                    </button>
                </div>
                <nav className="wb-rail-nav">
                    <div className="wb-company-filter wb-rail-wide-only">
                        <SelectField
                            ariaLabel="Filter by company"
                            icon={Building2}
                            className="wb-company-select"
                            value={selectedCompany}
                            options={[
                                { value: '', label: 'All companies' },
                                ...(companies.server?.companies ?? []).map((company) => ({
                                    value: company.id,
                                    label: `${company.name}${company.archived ? ' (archived)' : ''}`,
                                })),
                            ]}
                            onChange={(value) => {
                                setCompanySelection({ space, value });
                                resetFilteredGroupOverrides();
                            }}
                        />
                        <button
                            type="button"
                            className="wb-icon-button wb-company-settings"
                            aria-label="Manage companies"
                            data-tooltip="Manage companies"
                            data-tooltip-pos="bottom-right"
                            onClick={() => setManagingCompanies(true)}
                        >
                            <Settings size={16} aria-hidden="true" />
                        </button>
                    </div>
                    <RailItem
                        label="Everything"
                        count={
                            activeEntries.length +
                            globalNotes.notes.length +
                            (space === 'home' ? activeIdeas.length : 0) +
                            spaceTasks.filter((task) => !hideCompleted || !task.completed).length
                        }
                        active={view === 'everything'}
                        icon={<Folder size={14} />}
                        onClick={() => chooseView('everything')}
                    />
                    <RailItem
                        label="Global Notes"
                        count={globalNotes.notes.length}
                        active={view === 'global'}
                        icon={<Globe size={14} />}
                        onClick={() => chooseView('global')}
                    />
                    <RailItem
                        label="Daily Notes"
                        count={activeEntries.length}
                        active={view === 'daily'}
                        icon={<FileText size={14} />}
                        onClick={() => chooseView('daily')}
                    />
                    <RailItem
                        label="Tasks"
                        count={spaceTasks.filter((task) => !hideCompleted || !task.completed).length}
                        active={view === 'tasks'}
                        icon={<ListTodo size={14} />}
                        onClick={() => chooseView('tasks')}
                    />
                    <div role="separator" className="wb-rail-divider" />
                    <button
                        type="button"
                        className="wb-rail-item wb-archive-parent"
                        aria-label="Archived"
                        data-active={view === 'archive' || undefined}
                        aria-expanded={archiveState.expanded}
                        onClick={() => setArchiveExpanded(!archiveState.expanded)}
                        data-tooltip="Archived"
                        data-tooltip-pos="top-left"
                    >
                        <span>
                            <Archive size={14} aria-hidden="true" />
                            <span>Archived</span>
                            <span className="wb-archive-chevron">
                                {archiveState.expanded ? (
                                    <ChevronDown size={13} aria-hidden="true" />
                                ) : (
                                    <ChevronRight size={13} aria-hidden="true" />
                                )}
                            </span>
                        </span>
                        <span className="wb-rail-count">
                            {(space === 'home' ? archivedIdeas.length : 0) +
                                archivedEntries.length +
                                archivedTasks.length}
                        </span>
                    </button>
                    {archiveState.expanded && (
                        <div className="wb-archive-children" aria-label="Archive categories">
                            <RailItem
                                label="Notes"
                                count={archivedEntries.length}
                                active={route === '/archive/notes'}
                                indent
                                icon={<FileText size={14} />}
                                onClick={() => chooseArchiveCategory('notes')}
                            />
                            <RailItem
                                label="Tasks"
                                count={archivedTasks.length}
                                active={route === '/archive/tasks'}
                                indent
                                icon={<ListTodo size={14} />}
                                onClick={() => chooseArchiveCategory('tasks')}
                            />
                            <RailItem
                                label="Solutions"
                                count={space === 'home' ? archivedIdeas.length : 0}
                                active={route === '/archive/solutions'}
                                indent
                                icon={<Boxes size={14} />}
                                onClick={() => chooseArchiveCategory('solutions')}
                            />
                        </div>
                    )}
                    {space === 'home' && <div role="separator" className="wb-rail-divider" />}
                    {space === 'home' && (
                        <button
                            type="button"
                            className="wb-rail-item wb-solutions-parent"
                            aria-label="Solutions"
                            data-active={view === 'ideas' || view === 'pinned' || undefined}
                            aria-expanded={!railCollapsed && solutionsExpanded}
                            onClick={() => {
                                if (railCollapsed) {
                                    chooseView('ideas');
                                } else {
                                    setSolutionsNavigationExpanded(!solutionsExpanded);
                                }
                            }}
                            data-tooltip="Solutions"
                            data-tooltip-pos="top-left"
                        >
                            <span>
                                <Boxes size={14} aria-hidden="true" />
                                <span>Solutions</span>
                                <span className="wb-solutions-chevron">
                                    {solutionsExpanded ? (
                                        <ChevronDown size={13} aria-hidden="true" />
                                    ) : (
                                        <ChevronRight size={13} aria-hidden="true" />
                                    )}
                                </span>
                            </span>
                        </button>
                    )}
                    <div className="wb-rail-wide-only">
                        {space === 'home' && solutionsExpanded && (
                            <div className="wb-solutions-children" aria-label="Solutions">
                                <RailItem
                                    label="Pinned"
                                    count={activeIdeas.filter((idea) => idea.pinned).length}
                                    active={view === 'pinned'}
                                    icon={<Pin size={14} />}
                                    indent
                                    onClick={() => chooseView('pinned')}
                                />
                                {solutionGroups.map((sol) => (
                                    <RailItem
                                        key={sol.id}
                                        label={sol.name}
                                        count={sol.count}
                                        active={view === 'ideas' && selectedSolution === sol.id}
                                        dot="wb-dot-idea"
                                        indent
                                        onClick={() => chooseView('ideas', sol.id)}
                                    />
                                ))}
                            </div>
                        )}
                        <div role="separator" className="wb-rail-divider" />
                        <div className="wb-rail-section">Tags</div>
                        <div className="wb-tag-cloud">
                            {tags.map((tag) => (
                                <button
                                    key={tag}
                                    type="button"
                                    className="wb-mini-tag"
                                    aria-pressed={selectedTag === tag}
                                    onClick={() => {
                                        setSelectedTag((current) => (current === tag ? null : tag));
                                        resetFilteredGroupOverrides();
                                        if (route !== '/notes' && archiveCategory !== 'notes') navigate('/notes');
                                        setRailOpen(false);
                                    }}
                                >
                                    {tag}
                                </button>
                            ))}
                        </div>
                        <div role="separator" className="wb-rail-divider" />
                        <RailCalendar
                            today={today}
                            range={dateRange}
                            counts={dateCounts}
                            onSelect={selectDate}
                            onClear={() => {
                                setDateRange(null);
                                resetFilteredGroupOverrides();
                            }}
                        />
                    </div>
                </nav>
                <div className="wb-rail-footer wb-rail-wide-only">
                    <div className="wb-brand-tools">
                        <SyncBadge
                            status={worstStatus(
                                sync.status,
                                journal.status,
                                journalOrders.status,
                                globalNotes.status,
                                comments.status,
                                tasks.status,
                                companies.status
                            )}
                            waiting={
                                sync.waiting +
                                journal.waiting +
                                journalOrders.waiting +
                                globalNotes.waiting +
                                comments.waiting +
                                tasks.waiting +
                                companies.waiting
                            }
                            detail={syncError}
                            onRetry={refreshing ? undefined : () => void refreshAll()}
                        />
                        <button
                            className="wb-icon-button"
                            type="button"
                            aria-label="Refresh all"
                            data-tooltip="Refresh all"
                            data-tooltip-pos="top"
                            disabled={refreshing}
                            data-refreshing={refreshing || undefined}
                            onClick={() => void refreshAll()}
                        >
                            <RefreshCw size={15} />
                        </button>
                        <ThemeMenu />
                    </div>
                    {space === 'home' && (
                        <button
                            className="wb-icon-button"
                            type="button"
                            aria-label="Manage solutions"
                            data-tooltip="Manage solutions"
                            data-tooltip-pos="top-right"
                            onClick={() => setManagingSolutions(true)}
                        >
                            <Boxes size={15} />
                        </button>
                    )}
                </div>
            </aside>
            {railTooltip.portal}
            <ResizeHandle
                side="rail"
                value={railWidth}
                min={160}
                max={() => 340}
                reset={212}
                onChange={setRailWidth}
                label="Resize left rail"
            />
            <main className="wb-workspace">
                <header className="wb-topbar">
                    <div className="wb-topbar-left">
                        <button
                            className="wb-mobile-menu wb-icon-button"
                            type="button"
                            aria-label="Open navigation"
                            onClick={() => setRailOpen(true)}
                        >
                            <Menu size={18} />
                        </button>
                        <SelectField
                            ariaLabel="Space"
                            className="wb-mobile-space"
                            icon={space === 'home' ? House : Briefcase}
                            minPanelWidth={120}
                            value={space}
                            options={[
                                { value: 'home', label: 'Personal', icon: House },
                                { value: 'work', label: 'Professional', icon: Briefcase },
                            ]}
                            onChange={(value) => {
                                if (value !== 'home' && value !== 'work') return;
                                changeSpace(value);
                            }}
                        />
                        <span className="wb-view-title">{title}</span>
                        {selectedTag && (
                            <button
                                className="wb-active-tag"
                                type="button"
                                aria-label={`Clear tag filter: ${selectedTag}`}
                                onClick={() => {
                                    setSelectedTag(null);
                                    resetFilteredGroupOverrides();
                                }}
                            >
                                <span className="wb-active-tag-label">{selectedTag}</span>
                                <X size={11} aria-hidden="true" />
                            </button>
                        )}
                        <span className="wb-view-count">{taskView ? visibleTasks.length : datedItems.length}</span>
                    </div>
                    <div className="wb-topbar-right">
                        {rangePlan && rangePlan.targets.length > 0 && (
                            <button
                                className="wb-text-button wb-range-archive"
                                type="button"
                                aria-label={`${rangePlan.archived ? 'Archive' : 'Restore'} ${rangePlan.targets.length} in range`}
                                disabled={itemArchive.busy}
                                onClick={() => setRangeArchive(rangePlan)}
                            >
                                {rangePlan.archived ? (
                                    <Archive size={13} aria-hidden="true" />
                                ) : (
                                    <ArchiveRestore size={13} aria-hidden="true" />
                                )}
                                <span className="wb-range-label-verb">
                                    {rangePlan.archived ? 'Archive' : 'Restore'}{' '}
                                </span>
                                {rangePlan.targets.length}
                                <span className="wb-range-label-extra"> in range</span>
                            </button>
                        )}
                        {(view === 'tasks' || view === 'undated' || view === 'ideas') && (
                            <button
                                className="wb-text-button"
                                type="button"
                                onClick={() =>
                                    view === 'tasks' || view === 'undated'
                                        ? setHideCompleted((current) => !current)
                                        : (() => {
                                              if (
                                                  !hideDoneIdeas &&
                                                  selected?.type === 'idea' &&
                                                  selected.value.status === 'done'
                                              ) {
                                                  setSelected(null);
                                                  setReaderClosed(false);
                                              }
                                              setHideDoneIdeas((current) => !current);
                                          })()
                                }
                            >
                                {(view === 'tasks' || view === 'undated' ? hideCompleted : hideDoneIdeas)
                                    ? (view === 'tasks' || view === 'undated' ? doneTaskCount : doneIdeaCount) > 0
                                        ? `Show ${view === 'tasks' || view === 'undated' ? doneTaskCount : doneIdeaCount} done`
                                        : 'Show done'
                                    : 'Hide done'}
                            </button>
                        )}
                        <label className="wb-search">
                            <Search size={14} />
                            <span className="sr-only">Search {title}</span>
                            <input
                                type="search"
                                value={query}
                                placeholder="Search"
                                onChange={(event) => {
                                    setQuery(event.target.value);
                                    resetFilteredGroupOverrides();
                                }}
                            />
                        </label>
                        <button
                            className="wb-preview-toggle"
                            type="button"
                            aria-label="Previews"
                            aria-pressed={showPreviews}
                            onClick={() => setShowPreviews((current) => !current)}
                        >
                            <AlignLeft size={14} aria-hidden="true" />
                            <span className="wb-preview-label">Previews</span>
                        </button>
                        <button className="wb-primary-button" type="button" onClick={openNew}>
                            <Plus size={15} /> New
                        </button>
                    </div>
                </header>
                {dateRange && view !== 'global' && view !== 'undated' && (
                    <div className="wb-date-message" role="status">
                        {dateRange.start === dateRange.end
                            ? `Dated entries: ${formatEntryDate(dateRange.start)}.`
                            : `Dated entries: ${formatEntryDate(dateRange.start)} – ${formatEntryDate(dateRange.end)} (inclusive).`}
                    </div>
                )}
                {notice && (
                    <div className="wb-notice" role="alert">
                        <span>{notice}</span>
                        <button type="button" aria-label="Dismiss notice" onClick={clearNotice}>
                            <X size={16} />
                        </button>
                    </div>
                )}
                {tasks.conflicts.length > 0 && (
                    <div className="wb-notice" role="status">
                        <span>A task move needs review. Its editor text is saved on this device.</span>
                        <button type="button" onClick={() => setRecoveryId(tasks.conflicts[0].mutationId)}>
                            Review
                        </button>
                    </div>
                )}
                {itemArchive.pending && !itemArchive.busy && (
                    <div className="wb-notice" role="alert">
                        <span>An archive change didn&apos;t finish. Retry to apply it once, or discard it.</span>
                        <button
                            type="button"
                            onClick={() =>
                                void itemArchive.retryPending().then(({ error }) => setTaskActionError(error))
                            }
                        >
                            Retry
                        </button>
                        <button type="button" onClick={itemArchive.discardPending}>
                            Discard
                        </button>
                    </div>
                )}
                {companies.error && (
                    <div className="wb-notice" role="alert">
                        {companies.error}
                    </div>
                )}
                {companies.conflicts.map(({ mutation, conflict }) => (
                    <div className="wb-notice" role="alert" key={mutation.mutationId}>
                        <span>
                            Company for {mutation.itemKind === 'task' ? 'a task' : 'a note'} needs review: {conflict}{' '}
                            Desired:{' '}
                            {mutation.companyId
                                ? (companies.server?.companies.find((item) => item.id === mutation.companyId)?.name ??
                                  'Unavailable company')
                                : 'No company'}
                            .
                        </span>
                        <button
                            type="button"
                            onClick={() => {
                                const error = companies.retryConflict(mutation.mutationId);
                                if (error) setTaskActionError(error);
                            }}
                        >
                            Retry with current company
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                const error = companies.discardConflict(mutation.mutationId);
                                if (error) setTaskActionError(error);
                            }}
                        >
                            Discard change
                        </button>
                    </div>
                ))}
                <div className="wb-list" ref={listRef} data-mixed={view === 'everything' || undefined}>
                    {taskView ? (
                        <TaskList
                            tasks={visibleTasks}
                            readOnly={archiveCategory === 'tasks'}
                            emptyText={archiveCategory === 'tasks' ? 'No archived tasks.' : undefined}
                            hiddenCompleted={archiveCategory !== 'tasks' && hideCompleted}
                            doneCount={doneTaskCount}
                            selectedId={selected?.type === 'task' ? selected.value.id : null}
                            onShowCompleted={() => setHideCompleted(false)}
                            searchActive={Boolean(query.trim())}
                            cutoff={cutoff}
                            rangeActive={Boolean(dateRange)}
                            showPreviews={showPreviews}
                            groupOverrides={groupOverrides}
                            setGroupOverrides={setGroupOverrides}
                            undatedExpanded={taskUndatedExpanded}
                            canCollapseUndated={view === 'tasks'}
                            onToggleUndated={() => toggleUndatedSection(!taskUndatedExpanded)}
                            onToggle={toggleTask}
                            onSelect={(task) => {
                                setSelected({ type: 'task', value: task });
                                setReaderClosed(false);
                            }}
                            onEdit={(task) => {
                                setSelected({ type: 'task', value: task });
                                setReaderClosed(false);
                                openEdit({ type: 'task', value: task });
                            }}
                        />
                    ) : (
                        <>
                            {
                                <div className="wb-column-header" role="row">
                                    <div>
                                        <span className="wb-column-label">Date</span>
                                        <ColumnHandle
                                            name="date"
                                            value={columns.date}
                                            min={88}
                                            max={150}
                                            onChange={(date) => setColumns((current) => ({ ...current, date }))}
                                        />
                                    </div>
                                    <div>
                                        <span className="wb-column-label">Title</span>
                                        <ColumnHandle
                                            name="title"
                                            value={columns.title}
                                            min={140}
                                            max={480}
                                            onChange={(title) => setColumns((current) => ({ ...current, title }))}
                                        />
                                    </div>
                                    {view === 'everything' && (
                                        <div>
                                            <span className="wb-column-label">Type</span>
                                            <ColumnHandle
                                                name="type"
                                                value={columns.type}
                                                min={60}
                                                max={160}
                                                onChange={(type) => setColumns((current) => ({ ...current, type }))}
                                            />
                                        </div>
                                    )}
                                    <div>
                                        <span className="wb-column-label">Solution / Tag</span>
                                    </div>
                                </div>
                            }
                            {(() => {
                                const monthGroups = groups.filter(([key]) => key.startsWith('month:'));
                                const expandMatches = Boolean(query.trim() || selectedTag || dateRange);
                                const renderGroup = ([group, items]: [string, ListItem[]]) => {
                                    const isMonth = group.startsWith('month:');
                                    const expanded =
                                        group === 'undated'
                                            ? sectionExpanded
                                            : (groupOverrides[group] ??
                                              (expandMatches || archiveCategory !== 'solutions'));
                                    const label =
                                        group === 'undated'
                                            ? 'No date'
                                            : archiveCategory === 'solutions'
                                              ? (solutionName(solutionsState.solutions, group.slice(8)) ?? 'Unassigned')
                                              : group === 'evergreen'
                                                ? 'Global'
                                                : monthLabel(group.slice(6));
                                    const siblings =
                                        archiveCategory === 'solutions'
                                            ? groups.filter(([key]) => !key.startsWith('month:'))
                                            : [];
                                    return (
                                        <section
                                            key={group}
                                            className={
                                                isMonth
                                                    ? 'wb-month-rows'
                                                    : group === 'evergreen'
                                                      ? 'wb-evergreen-group'
                                                      : group === 'undated'
                                                        ? 'wb-undated-group'
                                                        : undefined
                                            }
                                            aria-label={label}
                                        >
                                            {!isMonth && (
                                                <button
                                                    type="button"
                                                    className="wb-group-header"
                                                    aria-expanded={expanded}
                                                    onClick={() => {
                                                        if (group === 'undated') {
                                                            toggleUndatedSection(!expanded);
                                                            return;
                                                        }
                                                        setGroupOverrides((current) =>
                                                            expanded
                                                                ? { ...current, [group]: false }
                                                                : {
                                                                      ...current,
                                                                      ...Object.fromEntries(
                                                                          siblings.map(([key]) => [key, false])
                                                                      ),
                                                                      [group]: true,
                                                                  }
                                                        );
                                                    }}
                                                >
                                                    <span className="wb-group-label">
                                                        {expanded ? (
                                                            <ChevronDown size={13} aria-hidden="true" />
                                                        ) : (
                                                            <ChevronRight size={13} aria-hidden="true" />
                                                        )}
                                                        <span>{label}</span>
                                                    </span>
                                                    <span>{items.length}</span>
                                                </button>
                                            )}
                                            {(isMonth || expanded) && (
                                                <DndContext
                                                    sensors={noteSensors}
                                                    collisionDetection={closestCenter}
                                                    onDragEnd={({ active, over }) => {
                                                        if (selectedCompany || archiveCategory === 'notes') return;
                                                        if (!over || active.id === over.id) return;
                                                        const moved = items.find(
                                                            (item) =>
                                                                item.type === 'daily' && item.value.id === active.id
                                                        );
                                                        const target = items.find(
                                                            (item) => item.type === 'daily' && item.value.id === over.id
                                                        );
                                                        if (!moved || !target || moved.date !== target.date) return;
                                                        const ids = items
                                                            .filter(
                                                                (item) =>
                                                                    item.type === 'daily' && item.date === moved.date
                                                            )
                                                            .map((item) => item.value.id);
                                                        const from = ids.indexOf(String(active.id));
                                                        const to = ids.indexOf(String(over.id));
                                                        if (from < 0 || to < 0) return;
                                                        // Hidden notes (archived or filtered out) keep their slots.
                                                        const ranks = new Map(
                                                            (
                                                                journalOrders.orders.get(`${moved.date}:${space}`)
                                                                    ?.orderedIds ?? []
                                                            ).map((id, index) => [id, index])
                                                        );
                                                        const day = spaceEntries
                                                            .filter((entry) => entry.entryDate === moved.date)
                                                            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
                                                            .sort(
                                                                (a, b) =>
                                                                    (ranks.get(a.id) ?? Infinity) -
                                                                    (ranks.get(b.id) ?? Infinity)
                                                            )
                                                            .map((entry) => entry.id);
                                                        const shown = new Set(ids);
                                                        const reordered = arrayMove(ids, from, to);
                                                        let slot = 0;
                                                        journalOrders.reorder(
                                                            moved.date,
                                                            space,
                                                            day.map((id) => (shown.has(id) ? reordered[slot++] : id))
                                                        );
                                                    }}
                                                >
                                                    <SortableContext
                                                        items={items
                                                            .filter((item) => item.type === 'daily')
                                                            .map((item) => item.value.id)}
                                                        strategy={verticalListSortingStrategy}
                                                    >
                                                        {items.map((item, index) => {
                                                            const next = items[index + 1];
                                                            const selectedRow =
                                                                selected?.type === item.type &&
                                                                selected.value.id === item.value.id;
                                                            const solution =
                                                                item.type === 'idea' &&
                                                                view !== 'archive' &&
                                                                !(view === 'ideas' && selectedSolution)
                                                                    ? solutionName(
                                                                          solutionsState.solutions,
                                                                          item.value.solution
                                                                      )
                                                                    : null;
                                                            const badges = [
                                                                ...(solution
                                                                    ? [{ label: solution, isSolution: true }]
                                                                    : []),
                                                                ...item.tags.map((tag) => ({
                                                                    label: tag,
                                                                    isSolution: false,
                                                                })),
                                                            ].slice(0, 3);
                                                            const row = (
                                                                <div
                                                                    className="wb-list-row"
                                                                    data-entry-date={item.date || undefined}
                                                                    data-day-end={
                                                                        !next || next.date !== item.date || undefined
                                                                    }
                                                                    data-selected={selectedRow || undefined}
                                                                >
                                                                    <button
                                                                        className="wb-list-select"
                                                                        type="button"
                                                                        aria-label={`View ${item.title}`}
                                                                        onClick={() => {
                                                                            setSelected(item);
                                                                            setReaderClosed(false);
                                                                        }}
                                                                    />
                                                                    <span className="wb-cell-date">
                                                                        {item.type === 'global' ? (
                                                                            <Globe size={12} aria-label="Global" />
                                                                        ) : item.type === 'idea' &&
                                                                          item.value.pinned ? (
                                                                            <Pin size={12} aria-label="Pinned" />
                                                                        ) : item.date ? (
                                                                            shortDate(item.date)
                                                                        ) : (
                                                                            <CalendarOff
                                                                                size={12}
                                                                                aria-label="No date"
                                                                            />
                                                                        )}
                                                                    </span>
                                                                    <span className="wb-cell-title">
                                                                        <i className={`wb-dot ${dotClass(item)}`} />
                                                                        <span className="wb-title-content">
                                                                            {itemLocked(item) ? (
                                                                                <span className="wb-list-edit-title">
                                                                                    {item.title}
                                                                                </span>
                                                                            ) : (
                                                                                <button
                                                                                    className="wb-list-edit-title"
                                                                                    type="button"
                                                                                    aria-label={`Edit ${item.title}`}
                                                                                    onClick={() => {
                                                                                        setSelected(item);
                                                                                        setReaderClosed(false);
                                                                                        openEdit(item);
                                                                                    }}
                                                                                >
                                                                                    {item.title}
                                                                                </button>
                                                                            )}
                                                                            {showPreviews && (
                                                                                <span className="wb-cell-preview">
                                                                                    {previewText(item.body) || '—'}
                                                                                </span>
                                                                            )}
                                                                        </span>
                                                                    </span>
                                                                    {view === 'everything' && (
                                                                        <span className="wb-cell-type">
                                                                            {item.type === 'daily'
                                                                                ? 'Daily note'
                                                                                : item.type === 'idea'
                                                                                  ? 'Solution'
                                                                                  : item.type === 'task'
                                                                                    ? 'Task'
                                                                                    : 'Global'}
                                                                        </span>
                                                                    )}
                                                                    <span className="wb-cell-badges">
                                                                        {badges.map((badge) => (
                                                                            <span
                                                                                className={
                                                                                    badge.isSolution
                                                                                        ? 'pill-meta idea'
                                                                                        : 'pill-meta'
                                                                                }
                                                                                key={`${badge.isSolution ? 'solution' : 'tag'}-${badge.label}`}
                                                                            >
                                                                                {badge.label}
                                                                            </span>
                                                                        ))}
                                                                    </span>
                                                                </div>
                                                            );
                                                            if (item.type !== 'daily')
                                                                return (
                                                                    <div key={`${item.type}-${item.value.id}`}>
                                                                        {row}
                                                                    </div>
                                                                );
                                                            const dayCount = items.filter(
                                                                (other) =>
                                                                    other.type === 'daily' && other.date === item.date
                                                            ).length;
                                                            return (
                                                                <SortableNoteRow
                                                                    key={`daily-${item.value.id}`}
                                                                    item={item}
                                                                    enabled={
                                                                        dayCount > 1 &&
                                                                        !query.trim() &&
                                                                        !selectedTag &&
                                                                        !selectedCompany &&
                                                                        journalOrders.available &&
                                                                        journal.waiting === 0
                                                                    }
                                                                >
                                                                    {row}
                                                                </SortableNoteRow>
                                                            );
                                                        })}
                                                    </SortableContext>
                                                </DndContext>
                                            )}
                                        </section>
                                    );
                                };
                                return (
                                    <>
                                        {groups.filter(([key]) => !key.startsWith('month:')).map(renderGroup)}
                                        {monthGroups.map(([key, items]) => {
                                            const month = key.slice(6);
                                            const expanded = groupOverrides[key] ?? expandMatches;
                                            const label = monthLabel(month);
                                            const olderCount = dateRange
                                                ? items.length
                                                : items.filter((item) => item.date < cutoff).length;
                                            const shown = dateRange
                                                ? expanded
                                                    ? items
                                                    : []
                                                : items.filter((item) => item.date >= cutoff || expanded);
                                            return (
                                                <section key={key} aria-label={label}>
                                                    <MonthHeader
                                                        label={label}
                                                        count={items.length}
                                                        olderCount={olderCount}
                                                        expanded={expanded}
                                                        rangeActive={Boolean(dateRange)}
                                                        onToggle={() =>
                                                            setGroupOverrides((current) => ({
                                                                ...current,
                                                                [key]: !expanded,
                                                            }))
                                                        }
                                                    />
                                                    {shown.length > 0 && renderGroup([key, shown])}
                                                </section>
                                            );
                                        })}
                                    </>
                                );
                            })()}
                            {groups.length === 0 && listReady && (
                                <EmptyState
                                    text={
                                        query.trim()
                                            ? 'No entries match this search.'
                                            : selectedTag
                                              ? 'No entries match this filter.'
                                              : archiveCategory === 'notes'
                                                ? 'No archived notes.'
                                                : `No entries in ${title}.`
                                    }
                                />
                            )}
                        </>
                    )}
                </div>
            </main>
            {selected && !readerClosed && !maximized && (
                <ResizeHandle
                    side="reader"
                    value={readerWidth}
                    min={320}
                    max={() => Math.max(320, innerWidth - 520)}
                    reset={500}
                    onChange={setReaderWidth}
                    label="Resize reading pane"
                />
            )}
            {selected && !readerClosed && (
                <aside
                    ref={readerRef}
                    className="wb-reader"
                    data-maximized={maximized || undefined}
                    aria-label={selected.type === 'task' ? 'Task reader' : 'Entry reader'}
                >
                    <header className="wb-reader-header">
                        <div className="wb-reader-meta">
                            <button
                                className="wb-reader-back wb-icon-button"
                                type="button"
                                aria-label="Back to list"
                                onClick={() => {
                                    setReaderClosed(true);
                                    setMaximized(false);
                                }}
                            >
                                <X size={17} />
                            </button>
                            <span className={`wb-dot ${dotClass(selected)}`} />
                            <span>{getSelectedCategory(selected, solutionsState.solutions)}</span>
                            {selected.type !== 'global' && (
                                <>
                                    <span>·</span>
                                    <span>
                                        {selected.type === 'daily'
                                            ? formatEntryDate(selected.value.entryDate)
                                            : selected.type === 'task'
                                              ? selected.value.taskDate
                                                  ? formatEntryDate(selected.value.taskDate)
                                                  : 'No date'
                                              : formatEntryDate(localDateKey(new Date(selected.value.updatedAt)))}
                                    </span>
                                </>
                            )}
                            {selected.type === 'idea' && <IssueMetaLink link={selected.value.githubIssue} />}
                        </div>
                        <div className="wb-reader-actions">
                            {!itemLocked(selected) && (
                                <button
                                    className="wb-icon-button"
                                    type="button"
                                    aria-label="Edit"
                                    data-tooltip="Edit"
                                    data-tooltip-pos="bottom"
                                    onClick={() => openEdit(selected)}
                                >
                                    <Pencil size={15} />
                                </button>
                            )}
                            <div
                                className="wb-reader-menu"
                                onBlur={(event) => {
                                    if (!event.currentTarget.contains(event.relatedTarget)) {
                                        setReaderMenuOpen(false);
                                        setConfirmingReaderDeleteId(null);
                                    }
                                }}
                                onKeyDown={(event) => {
                                    if (event.key === 'Escape') {
                                        setReaderMenuOpen(false);
                                        setConfirmingReaderDeleteId(null);
                                        event.currentTarget
                                            .querySelector<HTMLButtonElement>('.wb-reader-menu-trigger')
                                            ?.focus();
                                    }
                                }}
                            >
                                <button
                                    className="wb-icon-button wb-reader-menu-trigger"
                                    type="button"
                                    aria-label="More actions"
                                    aria-expanded={readerMenuOpen}
                                    data-tooltip="More actions"
                                    data-tooltip-pos="bottom"
                                    onClick={() => {
                                        setReaderMenuOpen((current) => !current);
                                        setConfirmingReaderDeleteId(null);
                                    }}
                                >
                                    <Ellipsis size={17} />
                                </button>
                                {readerMenuOpen && (
                                    <div className="wb-reader-menu-panel" aria-label="Reader actions">
                                        {selected.type === 'idea' && (
                                            <>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        updateIdea(selected.value, { pinned: !selected.value.pinned });
                                                        setReaderMenuOpen(false);
                                                    }}
                                                >
                                                    {selected.value.pinned ? <PinOff size={15} /> : <Pin size={15} />}
                                                    {selected.value.pinned ? 'Unpin' : 'Pin'}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        updateIdea(selected.value, {
                                                            archived: !selected.value.archived,
                                                            status: statusForSolution(
                                                                selected.value.solution,
                                                                selected.value.archived ? 'open' : 'done'
                                                            ),
                                                        });
                                                        setReaderMenuOpen(false);
                                                    }}
                                                >
                                                    {selected.value.archived ? (
                                                        <ArchiveRestore size={15} />
                                                    ) : (
                                                        <Archive size={15} />
                                                    )}
                                                    {selected.value.archived ? 'Restore' : 'Archive'}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setEditing(
                                                            newEntry('solution', { duplicateSource: selected.value })
                                                        );
                                                        setReaderMenuOpen(false);
                                                    }}
                                                >
                                                    <Copy size={15} /> Duplicate
                                                </button>
                                                <GithubIssueActions
                                                    idea={selected.value}
                                                    repository={
                                                        solutionsState.solutions.find(
                                                            (item) => item.id === selected.value.solution
                                                        )?.repository
                                                    }
                                                    serverVersion={sync.serverVersions.get(selected.value.id)}
                                                    pending={sync.pendingIds.has(selected.value.id)}
                                                    mergeIdea={sync.mergeIdea}
                                                    refresh={sync.refresh}
                                                    onError={setTaskActionError}
                                                    onDone={() => setReaderMenuOpen(false)}
                                                />
                                            </>
                                        )}
                                        {(selected.type === 'daily' ||
                                            (selected.type === 'task' &&
                                                (selected.value.taskDate !== null || itemLocked(selected)))) && (
                                            <button
                                                type="button"
                                                disabled={itemArchive.busy}
                                                onClick={() => {
                                                    setReaderMenuOpen(false);
                                                    void archiveSelected(selected);
                                                }}
                                            >
                                                {itemLocked(selected) ? (
                                                    <ArchiveRestore size={15} />
                                                ) : (
                                                    <Archive size={15} />
                                                )}
                                                {itemLocked(selected) ? 'Restore' : 'Archive'}
                                            </button>
                                        )}
                                        {!itemLocked(selected) && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (confirmingReaderDeleteId !== selected.value.id) {
                                                        setConfirmingReaderDeleteId(selected.value.id);
                                                        return;
                                                    }
                                                    setReaderMenuOpen(false);
                                                    deleteSelected();
                                                }}
                                            >
                                                <Trash2 size={15} />
                                                {confirmingReaderDeleteId === selected.value.id
                                                    ? 'Confirm delete'
                                                    : 'Delete'}
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>
                            <button
                                className="wb-icon-button wb-maximize"
                                type="button"
                                aria-label={maximized ? 'Restore reader' : 'Maximize reader'}
                                data-tooltip={maximized ? 'Restore reader' : 'Maximize reader'}
                                data-tooltip-pos="bottom-right"
                                onClick={() => setMaximized((current) => !current)}
                            >
                                {maximized ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                            </button>
                            <button
                                className="wb-icon-button wb-reader-close"
                                type="button"
                                aria-label="Close reader"
                                data-tooltip="Close reader"
                                data-tooltip-pos="bottom-right"
                                onClick={() => {
                                    setReaderClosed(true);
                                    setMaximized(false);
                                }}
                            >
                                <X size={17} />
                            </button>
                        </div>
                    </header>
                    <div
                        className={`wb-reader-body ${selected.type === 'task' ? 'wb-reader-task' : 'wb-reader-note'}`}
                        style={{ '--wb-reader-font-scale': readerFontSize / 100 } as CSSProperties}
                    >
                        <div className="wb-reader-title-row">
                            <h2>{selected.type === 'daily' ? noteHeading(selected.value) : selected.value.title}</h2>
                            <div className="wb-reader-font-actions">
                                <button
                                    className="wb-icon-button"
                                    type="button"
                                    aria-label="Decrease reader font size"
                                    data-tooltip="Decrease font size"
                                    data-tooltip-pos="bottom-right"
                                    disabled={readerFontSize <= READER_FONT_MIN}
                                    onClick={() =>
                                        setReaderFontSize((size) => Math.max(READER_FONT_MIN, size - READER_FONT_STEP))
                                    }
                                >
                                    <Minus size={15} aria-hidden="true" />
                                </button>
                                <button
                                    className="wb-icon-button wb-reader-font-reset"
                                    type="button"
                                    aria-label="Reset reader font size"
                                    data-tooltip="Reset font size"
                                    data-tooltip-pos="bottom-right"
                                    disabled={readerFontSize === READER_FONT_DEFAULT}
                                    onClick={() => setReaderFontSize(READER_FONT_DEFAULT)}
                                >
                                    100%
                                </button>
                                <button
                                    className="wb-icon-button"
                                    type="button"
                                    aria-label="Increase reader font size"
                                    data-tooltip="Increase font size"
                                    data-tooltip-pos="bottom-right"
                                    disabled={readerFontSize >= READER_FONT_MAX}
                                    onClick={() =>
                                        setReaderFontSize((size) => Math.min(READER_FONT_MAX, size + READER_FONT_STEP))
                                    }
                                >
                                    <Plus size={15} aria-hidden="true" />
                                </button>
                            </div>
                        </div>
                        {selected.type === 'task' ? (
                            <>
                                <dl className="wb-task-fields">
                                    <div className="wb-task-field">
                                        <dt>Status</dt>
                                        <dd>
                                            <span
                                                className="wb-task-status"
                                                data-status={selected.value.completed ? 'completed' : undefined}
                                            >
                                                {selected.value.completed
                                                    ? 'Done'
                                                    : checklistProgress.checked > 0
                                                      ? 'In progress'
                                                      : 'Open'}
                                            </span>
                                        </dd>
                                    </div>
                                    <div className="wb-task-field wb-task-details">
                                        <dt>
                                            <span className="wb-task-details-label">Details</span>
                                            <span className="wb-task-steps-label">Steps</span>
                                            {checklistProgress.total > 0 && (
                                                <span className="wb-task-steps-count">
                                                    {checklistProgress.checked} of {checklistProgress.total}
                                                </span>
                                            )}
                                        </dt>
                                        <dd>
                                            {checklistProgress.total > 0 && (
                                                <div
                                                    className="wb-task-progress"
                                                    role="progressbar"
                                                    aria-label="Steps done"
                                                    aria-valuemin={0}
                                                    aria-valuemax={checklistProgress.total}
                                                    aria-valuenow={checklistProgress.checked}
                                                >
                                                    <i
                                                        style={{
                                                            width: `${(checklistProgress.checked / checklistProgress.total) * 100}%`,
                                                        }}
                                                    />
                                                </div>
                                            )}
                                            <MarkdownNoteBody
                                                body={selected.value.body || 'No details yet.'}
                                                className="idea-body markdown-body"
                                                cycleSkipped
                                                onBodyChange={
                                                    itemLocked(selected)
                                                        ? undefined
                                                        : (body, completed) => {
                                                              const task = selected.value;
                                                              const error = tasks.save({
                                                                  id: task.id,
                                                                  taskDate: task.taskDate,
                                                                  category: task.category,
                                                                  title: task.title,
                                                                  body,
                                                              });
                                                              if (error) return;
                                                              if (
                                                                  completed !== task.completed &&
                                                                  tasks.complete(task, completed)
                                                              )
                                                                  return;
                                                              setSelected({
                                                                  type: 'task',
                                                                  value: { ...task, body, completed },
                                                              });
                                                          }
                                                }
                                            />
                                        </dd>
                                    </div>
                                </dl>
                            </>
                        ) : selected.type === 'idea' ? (
                            <>
                                {selected.value.tags.length > 0 && (
                                    <div className="wb-reader-pills">
                                        {selected.value.tags.map((tag) => (
                                            <span className="pill-meta" key={tag}>
                                                {tag}
                                            </span>
                                        ))}
                                    </div>
                                )}
                                <dl className="wb-task-fields wb-idea-fields">
                                    <div className="wb-task-field">
                                        <dt>Status</dt>
                                        <dd>
                                            {selected.value.status === 'in-progress'
                                                ? 'In progress'
                                                : selected.value.status === 'n/a'
                                                  ? 'N/A'
                                                  : selected.value.status === 'done'
                                                    ? 'Done'
                                                    : 'Open'}
                                        </dd>
                                    </div>
                                    <div className="wb-task-field">
                                        <dt>Priority</dt>
                                        <dd>
                                            {selected.value.priority.charAt(0).toUpperCase() +
                                                selected.value.priority.slice(1)}
                                        </dd>
                                    </div>
                                </dl>
                                <MarkdownNoteBody
                                    body={selected.value.body || 'No details yet.'}
                                    className="idea-body markdown-body"
                                    onBodyChange={(body) => updateIdea(selected.value, { body })}
                                />
                            </>
                        ) : (
                            <NoteReader
                                key={`${selected.type}-${selected.value.id}`}
                                selected={selected}
                                journal={journal}
                                globalNotes={globalNotes}
                                comments={comments}
                                readOnly={itemLocked(selected)}
                            />
                        )}
                    </div>
                </aside>
            )}{' '}
            {[editing, splitEditing].map(
                (current) =>
                    current && (
                        <EntryDialog
                            key={editingKey(current)}
                            target={current}
                            space={space}
                            knownTags={knownTags}
                            solutions={solutionsState.solutions}
                            companies={companies.server?.companies ?? null}
                            initialCompany={
                                current.mode === 'new'
                                    ? current.split
                                        ? companies.companyFor('task', current.split.sourceId)
                                        : current.copySourceId
                                          ? companies.companyFor('task', current.copySourceId)
                                          : companies.defaultFor(space)
                                    : current.type === 'task'
                                      ? companies.companyFor('task', current.task.id)
                                      : current.type === 'note' && !current.global
                                        ? companies.companyFor('journal', current.id)
                                        : null
                            }
                            draftKey={draftKey(current)}
                            details={entryDetails(current)}
                            onSaveNote={(input, companyId, companyBase) => {
                                if (input.kind === 'global') return announceSave(saveNote(input));
                                if (
                                    current.mode === 'edit' &&
                                    current.type === 'note' &&
                                    isArchived('journal', current.id)
                                )
                                    return 'Restore this note to change it.';
                                if (companyId !== undefined && !companies.server)
                                    return 'Company information is unavailable. Reconnect and reopen this editor.';
                                const id =
                                    current.mode === 'new' ? current.id : current.type === 'note' ? current.id : '';
                                const isNew = current.mode === 'new' || (current.type === 'note' && current.global);
                                const expected = companyBase;
                                const pending =
                                    companyId !== undefined && (isNew || companyId !== expected)
                                        ? companies.assign('journal', id, companyId, expected)
                                        : null;
                                if (pending?.error) return pending.error;
                                const error = saveNote(input);
                                if (error && pending?.mutationId)
                                    return companies.discardConflict(pending.mutationId) ?? error;
                                return announceSave(error);
                            }}
                            onSaveTask={(input: TaskInput, companyId, companyBase) => {
                                if (current.mode === 'edit' && isArchived('task', input.id))
                                    return 'Restore this task to change it.';
                                if (companyId !== undefined && !companies.server)
                                    return 'Company information is unavailable. Reconnect and reopen this editor.';
                                const isNew = current.mode === 'new';
                                if (current.mode === 'new' && current.split && !input.taskDate)
                                    return 'Choose a date for the new task.';
                                const expected = companyBase;
                                const pending =
                                    companyId !== undefined && (isNew || companyId !== expected)
                                        ? companies.assign('task', input.id, companyId, expected)
                                        : null;
                                if (pending?.error) return pending.error;
                                if (current.mode !== 'new' || !current.split) {
                                    const error = tasks.save(input);
                                    if (error && pending?.mutationId)
                                        return companies.discardConflict(pending.mutationId) ?? error;
                                    return announceSave(error);
                                }
                                if (!input.taskDate) return 'Choose a date for the new task.';
                                const source = tasks.tasks.find((task) => task.id === current.split?.sourceId);
                                if (
                                    !source ||
                                    source.body !== current.split.sourceBody ||
                                    source.title !== current.split.sourceOriginalTitle ||
                                    source.taskDate !== current.split.sourceTaskDate
                                )
                                    return (
                                        (pending?.mutationId && companies.discardConflict(pending.mutationId)) ||
                                        'The original task changed. Select the steps again.'
                                    );
                                const error = tasks.split({
                                    ...input,
                                    taskDate: input.taskDate,
                                    ...current.split,
                                    category: source.category,
                                });
                                if (error && pending?.mutationId)
                                    return companies.discardConflict(pending.mutationId) ?? error;
                                if (!error) setEditing(null);
                                return announceSave(error);
                            }}
                            onSaveSolution={(input) => announceSave(saveIdea(input))}
                            onSelectTaskSteps={(source, edits) => setSelectingSteps({ source, edits })}
                            onDelete={deleteEditing}
                            onClose={() => (current === splitEditing ? setSplitEditing(null) : setEditing(null))}
                            onDraftProtectionChange={
                                current === splitEditing ? setSplitProtection : setEditorProtection
                            }
                        />
                    )
            )}
            {saveToast && (
                <div key={saveToast.seq} className="wb-save-toast" data-queued={saveToast.queued} role="status">
                    {saveToast.queued ? (
                        <CloudOff size={14} aria-hidden="true" />
                    ) : (
                        <Check size={14} aria-hidden="true" />
                    )}
                    {saveToast.text}
                </div>
            )}
            {managingSolutions && (
                <SolutionsDialog
                    solutions={solutionsState.solutions}
                    onToggle={solutionsState.setDisabled}
                    onClose={() => setManagingSolutions(false)}
                />
            )}
            {managingCompanies && (
                <CompaniesDialog
                    state={companies.server}
                    manage={async (action) => {
                        const error = await companies.manage(action);
                        if (!error && action.kind === 'default' && action.category === space) setCompanySelection(null);
                        return error;
                    }}
                    onClose={() => setManagingCompanies(false)}
                />
            )}
            {showShortcuts && <ShortcutsDialog onClose={() => setShowShortcuts(false)} />}
            {rangeArchive && (
                <ArchiveRangeDialog
                    plan={rangeArchive}
                    busy={itemArchive.busy}
                    onClose={() => setRangeArchive(null)}
                    onConfirm={async () => {
                        const result = await applyArchive(rangeArchive.targets, rangeArchive.archived);
                        if (result) {
                            setRangeArchive(null);
                            setSelected(null);
                        }
                    }}
                />
            )}
            {recovery && (
                <TaskMoveRecovery
                    conflict={recovery}
                    onClose={() => setRecoveryId(null)}
                    onRemove={() => {
                        const error = tasks.discardConflict(recovery.mutationId);
                        if (error) setTaskActionError(error);
                        else setRecoveryId(null);
                    }}
                />
            )}
            {selectingSteps && (
                <SelectTaskSteps
                    title={selectingSteps.edits.title}
                    body={selectingSteps.edits.body}
                    onClose={() => setSelectingSteps(null)}
                    onContinue={(action, selectedBody, remaining) => {
                        const split =
                            action === 'move'
                                ? {
                                      sourceId: selectingSteps.source.id,
                                      sourceTaskDate: selectingSteps.source.taskDate,
                                      sourceNewTaskDate: selectingSteps.edits.taskDate,
                                      sourceOriginalTitle: selectingSteps.source.title,
                                      sourceTitle: selectingSteps.edits.title,
                                      sourceBody: selectingSteps.source.body,
                                      sourceEditedBody: selectingSteps.edits.body,
                                      remainingBody: remaining,
                                  }
                                : undefined;
                        setSplitEditing(
                            newEntry('task', {
                                body: selectedBody,
                                taskCategory: selectingSteps.source.category,
                                ...(action === 'copy' ? { copySourceId: selectingSteps.source.id } : {}),
                                ...(split ? { split } : {}),
                            })
                        );
                        setSelectingSteps(null);
                    }}
                />
            )}
        </div>
    );
}

function ArchiveRangeDialog({
    plan,
    busy,
    onClose,
    onConfirm,
}: {
    plan: RangeArchivePlan;
    busy: boolean;
    onClose: () => void;
    onConfirm: () => void;
}) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        dialog?.showModal();
        return () => {
            if (dialog?.open) dialog.close();
            if (previous?.isConnected) previous.focus({ preventScroll: true });
        };
    }, []);
    const verb = plan.archived ? 'Archive' : 'Restore';
    const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
    const range =
        plan.range.start === plan.range.end
            ? formatEntryDate(plan.range.start)
            : `${formatEntryDate(plan.range.start)} – ${formatEntryDate(plan.range.end)}`;
    const tooMany = plan.targets.length > ARCHIVE_BATCH_LIMIT;
    const left = [
        plan.globals > 0 && `${plural(plan.globals, 'global note')} (global notes can't be archived)`,
        plan.undated > 0 && `${plural(plan.undated, 'task')} with no date`,
        plan.waiting > 0 && `${plural(plan.waiting, 'item')} waiting to sync`,
    ].filter((line): line is string => Boolean(line));
    return (
        <dialog
            ref={dialogRef}
            className="dialog-backdrop solutions-dialog"
            aria-labelledby="archive-range-title"
            onCancel={(event) => {
                event.preventDefault();
                onClose();
            }}
        >
            <div className="idea-form solutions-form">
                <div className="entry-header">
                    <div className="entry-context">
                        <h2 id="archive-range-title">{verb} items in range</h2>
                    </div>
                    <div className="entry-actions">
                        <DialogCloseButton onClose={onClose} />
                    </div>
                </div>
                <p className="field-hint">
                    {range}, using the current filters. {plan.archived ? 'Archived items are read-only.' : ''}
                </p>
                <ul className="wb-archive-summary">
                    <li>{plural(plan.notes, 'daily note')}</li>
                    <li>{plural(plan.tasks, 'task')}</li>
                </ul>
                {left.length > 0 && (
                    <>
                        <p className="field-hint">Left out:</p>
                        <ul className="wb-archive-summary">
                            {left.map((line) => (
                                <li key={line}>{line}</li>
                            ))}
                        </ul>
                    </>
                )}
                {tooMany && (
                    <p className="field-hint" role="alert">
                        Narrow the range. One change can include up to {ARCHIVE_BATCH_LIMIT} items.
                    </p>
                )}
                <button
                    className="wb-primary-button"
                    type="button"
                    disabled={busy || tooMany || plan.targets.length === 0}
                    onClick={onConfirm}
                >
                    {busy
                        ? `${verb === 'Archive' ? 'Archiving' : 'Restoring'}…`
                        : `${verb} ${plural(plan.targets.length, 'item')}`}
                </button>
            </div>
        </dialog>
    );
}

function TaskMoveRecovery({
    conflict,
    onClose,
    onRemove,
}: {
    conflict: TaskSplitMutation;
    onClose: () => void;
    onRemove: () => void;
}) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const [confirming, setConfirming] = useState(false);
    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        dialog?.showModal();
        return () => {
            if (dialog?.open) dialog.close();
            if (previous?.isConnected) previous.focus({ preventScroll: true });
        };
    }, []);
    return (
        <dialog
            ref={dialogRef}
            className="dialog-backdrop solutions-dialog"
            aria-labelledby="task-recovery-title"
            onCancel={(event) => {
                event.preventDefault();
                onClose();
            }}
        >
            <div className="idea-form solutions-form">
                <div className="entry-header">
                    <div className="entry-context">
                        <h2 id="task-recovery-title">Recover task edits</h2>
                    </div>
                    <div className="entry-actions">
                        <DialogCloseButton onClose={onClose} />
                    </div>
                </div>
                <p className="field-hint">
                    The original changed elsewhere. Copy the text below before removing this recovery.
                </p>
                <label>
                    Original: {conflict.sourceTitle} ({conflict.sourceNewTaskDate ?? 'No date'})
                    <textarea readOnly value={conflict.sourceEditedBody} rows={6} />
                </label>
                <label>
                    New task: {conflict.title} ({conflict.taskDate})
                    <textarea readOnly value={conflict.body} rows={6} />
                </label>
                <button
                    className="wb-primary-button"
                    type="button"
                    onClick={() => (confirming ? onRemove() : setConfirming(true))}
                >
                    {confirming ? 'Confirm removal' : 'Remove recovery'}
                </button>
            </div>
        </dialog>
    );
}

function SelectTaskSteps({
    title,
    body,
    onClose,
    onContinue,
}: {
    title: string;
    body: string;
    onClose: () => void;
    onContinue: (action: 'move' | 'copy', selectedBody: string, remaining: string) => void;
}) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const items = useMemo(() => markdownTaskItems(body), [body]);
    const [mode, setMode] = useState<'move' | 'copy'>('move');
    const [selected, setSelected] = useState<number[]>([]);
    const [error, setError] = useState<string | null>(null);
    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        dialog?.showModal();
        dialog?.focus({ preventScroll: true });
        return () => {
            if (dialog?.open) dialog.close();
            if (previous?.isConnected) previous.focus({ preventScroll: true });
        };
    }, []);
    const continueWith = (action: 'move' | 'copy') => {
        try {
            const result = splitMarkdownTasks(
                body,
                selected.map((index) => items[index])
            );
            onContinue(action, result.moved, result.remaining);
        } catch (problem) {
            setError(
                problem instanceof Error
                    ? problem.message
                    : `Could not ${action === 'move' ? 'move' : 'copy'} these steps.`
            );
        }
    };
    const actionVerb = mode === 'move' ? 'Move' : 'Copy';
    const actionLabel =
        selected.length === 0
            ? `${actionVerb} steps`
            : `${actionVerb} ${selected.length} ${selected.length === 1 ? 'step' : 'steps'}`;
    return (
        <dialog
            ref={dialogRef}
            className="dialog-backdrop solutions-dialog"
            aria-labelledby="select-steps-title"
            tabIndex={-1}
            onCancel={(event) => {
                event.preventDefault();
                onClose();
            }}
            onClick={(event) => {
                if (event.target === dialogRef.current) onClose();
            }}
        >
            <div className="idea-form solutions-form">
                <div className="entry-header">
                    <div className="entry-context">
                        <h2 id="select-steps-title">Send steps to new task</h2>
                    </div>
                    <div className="entry-actions">
                        <DialogCloseButton onClose={onClose} />
                    </div>
                </div>
                <div
                    className="segmented wb-step-mode"
                    role="group"
                    aria-label="Action"
                    style={{ '--segment-index': mode === 'move' ? 0 : 1 } as CSSProperties}
                >
                    <div className="segment-fill" aria-hidden="true" />
                    <button
                        className="segment-button"
                        type="button"
                        aria-pressed={mode === 'move'}
                        onClick={() => setMode('move')}
                    >
                        <ArrowRight size={14} aria-hidden="true" />
                        Move
                    </button>
                    <button
                        className="segment-button"
                        type="button"
                        aria-pressed={mode === 'copy'}
                        onClick={() => setMode('copy')}
                    >
                        <Copy size={14} aria-hidden="true" />
                        Copy
                    </button>
                </div>
                <p className="field-hint">
                    {mode === 'move'
                        ? `Removes selected steps from ${title} when you save.`
                        : `Keeps ${title} unchanged and copies selected steps.`}
                </p>
                <div className="wb-step-selection">
                    {items.map((item, index) => {
                        const overlap = selected.some(
                            (other) => other !== index && item.start < items[other].end && items[other].start < item.end
                        );
                        return (
                            <label
                                key={`${item.start}-${item.end}`}
                                data-selected={selected.includes(index) || undefined}
                                data-disabled={overlap || undefined}
                            >
                                <input
                                    type="checkbox"
                                    checked={selected.includes(index)}
                                    disabled={overlap}
                                    onChange={(event) =>
                                        setSelected((current) =>
                                            event.target.checked
                                                ? [...current, index]
                                                : current.filter((value) => value !== index)
                                        )
                                    }
                                />
                                <span>{plainText(item.text.split('\n')[0])}</span>
                                {selected.includes(index) && <Check size={16} aria-hidden="true" />}
                            </label>
                        );
                    })}
                </div>
                {error && (
                    <p className="dialog-error" role="alert">
                        {error}
                    </p>
                )}
                <div className="wb-step-actions">
                    <span className="wb-step-count">
                        {selected.length === 0 ? 'None selected' : `${selected.length} selected`}
                    </span>
                    <button
                        className="wb-primary-button"
                        type="button"
                        disabled={selected.length === 0}
                        onClick={() => continueWith(mode)}
                    >
                        {actionLabel}
                    </button>
                </div>
            </div>
        </dialog>
    );
}

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const returnFocus = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        const previous = returnFocus.current;
        dialog?.showModal();
        dialog?.focus({ preventScroll: true });
        return () => {
            if (dialog?.open) dialog.close();
            if (previous?.isConnected) previous.focus({ preventScroll: true });
        };
    }, []);
    return (
        <dialog
            ref={dialogRef}
            className="dialog-backdrop solutions-dialog"
            aria-labelledby="shortcuts-title"
            tabIndex={-1}
            onCancel={(event) => {
                event.preventDefault();
                onClose();
            }}
            onClick={(event) => {
                if (event.target === dialogRef.current) onClose();
            }}
        >
            <div className="idea-form solutions-form">
                <div className="entry-header">
                    <div className="entry-context">
                        <h2 id="shortcuts-title">Keyboard shortcuts</h2>
                    </div>
                    <div className="entry-actions">
                        <DialogCloseButton onClose={onClose} />
                    </div>
                </div>
                <dl className="wb-shortcuts">
                    <div>
                        <dt>Switch Personal / Professional</dt>
                        <dd>
                            <kbd>Alt</kbd>
                            <kbd>Shift</kbd>
                            <kbd>P</kbd>
                        </dd>
                    </div>
                    <div>
                        <dt>Switch light / dark</dt>
                        <dd>
                            <kbd>Alt</kbd>
                            <kbd>Shift</kbd>
                            <kbd>T</kbd>
                        </dd>
                    </div>
                    <div>
                        <dt>New item</dt>
                        <dd>
                            <kbd>Alt</kbd>
                            <kbd>Shift</kbd>
                            <kbd>N</kbd>
                        </dd>
                    </div>
                    <div>
                        <dt>Keyboard shortcuts</dt>
                        <dd>
                            <kbd>Alt</kbd>
                            <kbd>Shift</kbd>
                            <kbd>?</kbd>
                        </dd>
                    </div>
                    <div>
                        <dt>Previous / next row</dt>
                        <dd>
                            <kbd>Up</kbd> / <kbd>Down</kbd>
                        </dd>
                    </div>
                    <div>
                        <dt>Everything / Daily Notes / Solutions / Tasks</dt>
                        <dd>
                            <kbd>E</kbd> / <kbd>N</kbd> / <kbd>S</kbd> / <kbd>T</kbd>
                        </dd>
                    </div>
                </dl>
            </div>
        </dialog>
    );
}

function RailItem({
    label,
    count,
    active,
    icon,
    dot,
    indent,
    onClick,
}: {
    label: string;
    count?: number;
    active: boolean;
    icon?: ReactNode;
    dot?: string;
    indent?: boolean | 2;
    onClick: () => void;
}) {
    const indentClass = indent === 2 ? ' wb-rail-item-indent-2' : indent ? ' wb-rail-item-indent' : '';
    return (
        <button
            className={`wb-rail-item${indentClass}`}
            type="button"
            aria-label={count ? `${label} ${count}` : label}
            data-tooltip={label}
            data-tooltip-pos="top-left"
            aria-current={active ? 'page' : undefined}
            onClick={onClick}
        >
            <span>
                {icon}
                {dot && <i className={`wb-dot ${dot}`} />}
                <span>{label}</span>
            </span>
            {count ? <span className="wb-rail-count">{count}</span> : null}
        </button>
    );
}

function useCollapsedRailTooltip(enabled: boolean) {
    const [target, setTarget] = useState<HTMLElement | null>(null);
    const tooltipRef = useRef<HTMLDivElement>(null);
    const dismiss = useCallback(() => setTarget(null), []);
    const show = (event: ReactFocusEvent<HTMLElement> | ReactMouseEvent<HTMLElement>) => {
        if (!enabled || !window.matchMedia('(min-width: 901px)').matches) return;
        if (!(event.target instanceof Element)) return;
        const control = event.target.closest<HTMLElement>('[data-tooltip]');
        if (control && event.currentTarget.contains(control)) setTarget(control);
    };
    const hide = (event: ReactFocusEvent<HTMLElement> | ReactMouseEvent<HTMLElement>) => {
        if (target && event.relatedTarget instanceof Node && target.contains(event.relatedTarget)) return;
        if (event.type === 'mouseout' && document.activeElement === target) return;
        if (event.type === 'blur' && target?.matches(':hover')) return;
        dismiss();
    };

    useLayoutEffect(() => {
        const tooltip = tooltipRef.current;
        const rail = target?.closest('.wb-rail');
        if (!enabled || !target || !tooltip || !rail) return;
        const railBounds = rail.getBoundingClientRect();
        const itemBounds = target.getBoundingClientRect();
        const bounds = tooltip.getBoundingClientRect();
        tooltip.style.left = `${Math.max(8, Math.min(railBounds.right + 6, window.innerWidth - bounds.width - 8))}px`;
        tooltip.style.top = `${Math.max(8, Math.min(itemBounds.top + (itemBounds.height - bounds.height) / 2, window.innerHeight - bounds.height - 8))}px`;
        tooltip.style.visibility = 'visible';
        window.addEventListener('scroll', dismiss, true);
        window.addEventListener('resize', dismiss);
        return () => {
            window.removeEventListener('scroll', dismiss, true);
            window.removeEventListener('resize', dismiss);
        };
    }, [enabled, target, dismiss]);

    return {
        onMouseOver: show,
        onMouseOut: hide,
        onFocus: show,
        onBlur: hide,
        dismiss,
        portal:
            enabled &&
            target &&
            createPortal(
                <div ref={tooltipRef} className="wb-collapsed-rail-tooltip" aria-hidden="true">
                    {target.dataset.tooltip}
                </div>,
                document.body
            ),
    };
}

function EmptyState({ text, action }: { text: string; action?: ReactNode }) {
    return (
        <div className="wb-empty">
            <p>{text}</p>
            {action}
        </div>
    );
}
function TaskSteps({ body }: { body: string }) {
    const { checked, total } = useMemo(() => countMarkdownTasks(body), [body]);
    if (total === 0) return null;
    return (
        <span className="pill-meta wb-task-steps" aria-label={`${checked} of ${total} steps done`}>
            {checked} of {total}
        </span>
    );
}
function MonthHeader({
    label,
    count,
    olderCount,
    expanded,
    rangeActive,
    onToggle,
}: {
    label: string;
    count: number;
    olderCount: number;
    expanded: boolean;
    rangeActive: boolean;
    onToggle: () => void;
}) {
    const content = (
        <>
            <span className="wb-group-label">
                {olderCount > 0 &&
                    (expanded ? (
                        <ChevronDown size={13} aria-hidden="true" />
                    ) : (
                        <ChevronRight size={13} aria-hidden="true" />
                    ))}
                <span>{label}</span>
            </span>
            <span>{count}</span>
        </>
    );
    return olderCount > 0 ? (
        <button
            type="button"
            className="wb-group-header wb-month-header"
            aria-expanded={expanded}
            aria-label={`${label}, ${count} ${count === 1 ? 'entry' : 'entries'}. ${expanded ? 'Hide' : 'Show'} ${olderCount} ${rangeActive ? '' : 'older '}${olderCount === 1 ? 'entry' : 'entries'}`}
            onClick={onToggle}
        >
            {content}
        </button>
    ) : (
        <div className="wb-group-header wb-month-header">{content}</div>
    );
}
function TaskList({
    tasks,
    readOnly = false,
    emptyText,
    hiddenCompleted,
    doneCount,
    searchActive,
    cutoff,
    rangeActive,
    showPreviews,
    groupOverrides,
    setGroupOverrides,
    undatedExpanded,
    canCollapseUndated,
    onToggleUndated,
    selectedId,
    onShowCompleted,
    onToggle,
    onSelect,
    onEdit,
}: {
    tasks: ServerTask[];
    readOnly?: boolean;
    emptyText?: string;
    hiddenCompleted: boolean;
    doneCount: number;
    searchActive: boolean;
    cutoff: string;
    rangeActive: boolean;
    showPreviews: boolean;
    groupOverrides: Record<string, boolean>;
    setGroupOverrides: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
    undatedExpanded: boolean;
    canCollapseUndated: boolean;
    onToggleUndated: () => void;
    selectedId: string | null;
    onShowCompleted: () => void;
    onToggle: (task: ServerTask) => void;
    onSelect: (task: ServerTask) => void;
    onEdit: (task: ServerTask) => void;
}) {
    if (tasks.length === 0)
        return (
            <EmptyState
                text={
                    searchActive
                        ? 'No tasks match this search.'
                        : hiddenCompleted && doneCount > 0
                          ? 'All caught up.'
                          : (emptyText ?? 'No tasks here.')
                }
                action={
                    !searchActive &&
                    hiddenCompleted &&
                    doneCount > 0 && (
                        <button className="wb-text-button" type="button" onClick={onShowCompleted}>
                            Show {doneCount} done
                        </button>
                    )
                }
            />
        );
    const renderTask = (task: ServerTask) => (
        <div
            className="wb-task-row"
            data-entry-date={task.taskDate ?? undefined}
            data-completed={task.completed || undefined}
            data-selected={task.id === selectedId || undefined}
            key={task.id}
        >
            <span className="wb-cell-date">{task.taskDate ? shortDate(task.taskDate) : 'No date'}</span>
            <button
                className="wb-task-check"
                type="button"
                aria-label={task.completed ? `Mark ${task.title} incomplete` : `Complete ${task.title}`}
                aria-pressed={task.completed}
                disabled={readOnly}
                onClick={() => onToggle(task)}
            >
                {task.completed && <Check size={13} />}
            </button>
            <div className="wb-task-content">
                <button
                    className="wb-task-select"
                    type="button"
                    aria-label={`View ${task.title}`}
                    aria-pressed={task.id === selectedId}
                    onClick={() => onSelect(task)}
                />
                <span className="wb-task-title">
                    <i className={`wb-dot ${dotClass({ type: 'task', value: task })}`} aria-hidden="true" />
                    <span className="wb-title-content">
                        {readOnly ? (
                            <strong>{task.title}</strong>
                        ) : (
                            <button
                                className="wb-list-edit-title"
                                type="button"
                                aria-label={`Edit ${task.title}`}
                                onClick={() => onEdit(task)}
                            >
                                <strong>{task.title}</strong>
                            </button>
                        )}
                        {showPreviews && <span className="wb-cell-preview">{previewText(task.body) || '—'}</span>}
                    </span>
                </span>
                <span className="wb-cell-badges">
                    <TaskSteps body={task.body} />
                </span>
            </div>
        </div>
    );
    const undated = tasks.filter((task) => task.taskDate === null);
    const grouped = new Map<string, ServerTask[]>();
    for (const task of [...tasks].sort((a, b) => (b.taskDate ?? '').localeCompare(a.taskDate ?? ''))) {
        if (task.taskDate === null) continue;
        const key = monthGroup(task.taskDate);
        grouped.set(key, [...(grouped.get(key) ?? []), task]);
    }
    return (
        <div className="wb-task-list">
            {undated.length > 0 && (
                <section aria-label="No date">
                    {canCollapseUndated ? (
                        <button
                            type="button"
                            className="wb-group-header wb-undated-header"
                            aria-expanded={undatedExpanded}
                            onClick={onToggleUndated}
                        >
                            <span className="wb-group-label">
                                {undatedExpanded ? (
                                    <ChevronDown size={13} aria-hidden="true" />
                                ) : (
                                    <ChevronRight size={13} aria-hidden="true" />
                                )}
                                No date
                            </span>
                            <span>{undated.length}</span>
                        </button>
                    ) : (
                        <div className="wb-group-header wb-undated-header">
                            No date <span>{undated.length}</span>
                        </div>
                    )}
                    {undatedExpanded && undated.map(renderTask)}
                </section>
            )}
            {[...grouped.entries()].map(([monthKey, items]) => {
                const month = monthKey.slice(6);
                const expanded = groupOverrides[monthKey] ?? (searchActive || rangeActive);
                const label = monthLabel(month);
                const olderCount = rangeActive
                    ? items.length
                    : items.filter((task) => task.taskDate && task.taskDate < cutoff).length;
                return (
                    <section key={monthKey} aria-label={label}>
                        <MonthHeader
                            label={label}
                            count={items.length}
                            olderCount={olderCount}
                            expanded={expanded}
                            rangeActive={rangeActive}
                            onToggle={() => setGroupOverrides((current) => ({ ...current, [monthKey]: !expanded }))}
                        />
                        {items
                            .filter(
                                (task) =>
                                    task.taskDate && (rangeActive ? expanded : task.taskDate >= cutoff || expanded)
                            )
                            .map(renderTask)}
                    </section>
                );
            })}
        </div>
    );
}
