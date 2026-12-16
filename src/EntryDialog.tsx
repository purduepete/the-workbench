import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, FormEvent, KeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import {
    Boxes,
    Building2,
    CircleDot,
    FileText,
    Globe,
    ListTodo,
    PanelRightClose,
    PanelRightOpen,
    Plus,
    Save,
    X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { globalNoteLimits, journalLimits, limits as ideaLimits } from '../shared/contracts';
import type { Solution } from '../shared/contracts';
import type { Company } from '../shared/companies';
import { defaultPriority, statusForSolution } from '../shared/status';
import { taskLimits } from '../shared/tasks';
import type { ServerTask, TaskCategory } from '../shared/tasks';
import { DateField } from './CalendarDialog';
import { parseTags, tagProblem } from './ideas';
import { priorityOptions, solutionOptions, statusOptions } from './IdeasPage';
import type { IdeaInput } from './IdeasPage';
import { localDateKey, noteHeading } from './journal';
import { MarkdownNoteEditor } from './MarkdownNote';
import { countMarkdownTasks } from './markdownTasks';
import { activeOutlineIndex, markdownOutline, plainHeadingText } from './markdownOutline';
import { isDraftCurrent } from './entryDraft';
import type { NoteSaveInput } from './NotesPage';
import { SelectField } from './SelectField';
import type { TaskInput } from './TasksPage';
import type { Idea, IdeaPriority, IdeaStatus } from './types';
import { formEdited, useEditorDismissal } from './useEditorDismissal';

export type EntryType = 'note' | 'task' | 'solution';

export type EntryTarget =
    | {
          mode: 'new';
          type: EntryType;
          id: string;
          date: string | null;
          global: boolean;
          /** Only New from Everything lets the user pick the type. */
          chooseType?: boolean;
          defaultSolution: string | null;
          duplicateSource?: Idea | null;
          /** Prefill for a new entry made from another one, such as Create task. */
          title?: string;
          body?: string;
          taskCategory?: TaskCategory;
          copySourceId?: string;
          split?: {
              sourceId: string;
              sourceTaskDate: string | null;
              sourceNewTaskDate: string | null;
              sourceOriginalTitle: string;
              sourceTitle: string;
              sourceBody: string;
              sourceEditedBody: string;
              remainingBody: string;
          };
      }
    | {
          mode: 'edit';
          type: 'note';
          id: string;
          date: string;
          global: boolean;
          note: { title: string; body: string; tags: string[] };
      }
    | { mode: 'edit'; type: 'task'; task: ServerTask }
    | { mode: 'edit'; type: 'solution'; idea: Idea };

export interface EntryDialogProps {
    target: EntryTarget;
    space: 'home' | 'work';
    /** Tags already used anywhere, offered as suggestions while typing. */
    knownTags: string[];
    /**
     * Identifies this entry's locally kept draft, so unsaved text can be restored after a reload or accidental close.
     * New entries share one slot per space instead; their draft records the chosen type.
     */
    draftKey: string;
    /** When the saved entry was created and last edited; absent for new entries. */
    details?: { createdAt?: string; updatedAt?: string };
    solutions: Solution[];
    companies: Company[] | null;
    initialCompany: string | null;
    onSaveNote: (
        input: NoteSaveInput,
        companyId: string | null | undefined,
        expectedCompanyId: string | null
    ) => string | null;
    onSaveTask: (
        input: TaskInput,
        companyId: string | null | undefined,
        expectedCompanyId: string | null
    ) => string | null;
    onSaveSolution: (input: IdeaInput) => string | null;
    onSelectTaskSteps: (task: ServerTask, edits: { title: string; body: string; taskDate: string | null }) => void;
    onDelete: () => string | null;
    onClose: () => void;
    onDraftProtectionChange: (protectedDraft: boolean) => void;
}

const noteTitleLimit = Math.min(journalLimits.title, globalNoteLimits.title);
// Tasks have no tags; their tag field is hidden and never saved, so it takes the note caps.
const limits: Record<EntryType, { title: number; body: number; tags: number; tagLength: number }> = {
    note: { title: noteTitleLimit, body: journalLimits.body, tags: journalLimits.tags, tagLength: journalLimits.tag },
    task: { title: taskLimits.title, body: taskLimits.body, tags: journalLimits.tags, tagLength: journalLimits.tag },
    solution: { title: ideaLimits.title, body: ideaLimits.body, tags: ideaLimits.tags, tagLength: ideaLimits.tag },
};
const typeLabels: Record<EntryType, string> = { note: 'Note', task: 'Task', solution: 'Solution' };
type TypeChoice = EntryType | 'global';
const PANEL_KEY = 'the-workbench.entry-panel';
const MIN_HEIGHT = 360;
const maxHeight = () => window.innerHeight - 32;
const clampHeight = (value: number) => Math.round(Math.max(MIN_HEIGHT, Math.min(value, maxHeight())));
const DRAFT_PREFIX = 'the-workbench.entry-draft:';
interface Draft {
    title: string;
    body: string;
    tags: string;
    savedAt: string;
    /** The type chosen when a new entry's draft was kept; Restore brings it back. */
    kind?: TypeChoice;
    /** The entry's server updatedAt when editing began; a different value now means the draft is stale. */
    base?: string;
    companyId?: string | null;
}
const readDraft = (key: string): Draft | null => {
    try {
        const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
        if (
            typeof value === 'object' &&
            value !== null &&
            'title' in value &&
            'body' in value &&
            'tags' in value &&
            'savedAt' in value &&
            typeof value.title === 'string' &&
            typeof value.body === 'string' &&
            typeof value.tags === 'string' &&
            typeof value.savedAt === 'string'
        )
            return {
                title: value.title,
                body: value.body,
                tags: value.tags,
                savedAt: value.savedAt,
                companyId:
                    'companyId' in value && (typeof value.companyId === 'string' || value.companyId === null)
                        ? value.companyId
                        : undefined,
                base: 'base' in value && typeof value.base === 'string' ? value.base : undefined,
                kind:
                    'kind' in value && typeof value.kind === 'string' && value.kind in choiceLabels
                        ? (value.kind as TypeChoice)
                        : undefined,
            };
    } catch {
        // An unreadable draft is ignored.
    }
    return null;
};
const writeDraft = (key: string, draft: Draft) => {
    try {
        localStorage.setItem(key, JSON.stringify(draft));
    } catch {
        // Without storage there is no draft to restore; editing still works.
    }
};
const removeDraft = (key: string) => {
    try {
        localStorage.removeItem(key);
    } catch {
        // Nothing to remove when storage is unavailable.
    }
};
const setFieldValue = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
};
/** Distance from the top of a textarea's content to a character, measured with an off-screen copy of its text. */
const textOffsetTop = (textarea: HTMLTextAreaElement, offset: number) => {
    const style = getComputedStyle(textarea);
    const mirror = document.createElement('div');
    for (const property of [
        'boxSizing',
        'width',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'borderTopWidth',
        'borderRightWidth',
        'borderBottomWidth',
        'borderLeftWidth',
        'fontFamily',
        'fontSize',
        'fontWeight',
        'lineHeight',
        'letterSpacing',
        'tabSize',
    ] as const)
        mirror.style[property] = style[property];
    Object.assign(mirror.style, {
        position: 'absolute',
        visibility: 'hidden',
        top: '0',
        left: '-9999px',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'break-word',
        borderStyle: 'solid',
    });
    mirror.textContent = textarea.value.slice(0, offset);
    const marker = document.createElement('span');
    marker.textContent = '\u200b';
    mirror.append(marker);
    document.body.append(mirror);
    const top = marker.offsetTop - parseFloat(style.paddingTop);
    mirror.remove();
    return Math.max(0, top);
};
const stampFormat = new Intl.DateTimeFormat(undefined, {
    month: '2-digit',
    day: '2-digit',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
});
const formatStamp = (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '' : stampFormat.format(date);
};
const formatDraftTime = (iso: string) => {
    const date = new Date(iso);
    const sameDay = date.toDateString() === new Date().toDateString();
    return sameDay ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : formatStamp(iso);
};
const wordCount = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0);
const readPanelOpen = () => {
    try {
        return localStorage.getItem(PANEL_KEY) !== 'closed';
    } catch {
        return true;
    }
};
const choiceLabels: Record<TypeChoice, string> = { note: 'Note', task: 'Task', global: 'Global', solution: 'Solution' };
const choiceIcons: Record<TypeChoice, LucideIcon> = { note: FileText, task: ListTodo, global: Globe, solution: Boxes };

function initialValues(target: EntryTarget) {
    if (target.mode === 'new') {
        const source = target.duplicateSource ?? null;
        return {
            title: source?.title ?? target.title ?? '',
            body: source?.body ?? target.body ?? '',
            tags: source?.tags ?? [],
            date: target.date,
            idea: source,
            solution: source ? source.solution : target.defaultSolution,
        };
    }
    if (target.type === 'note') return { ...target.note, date: target.date, idea: null, solution: null };
    if (target.type === 'task') {
        const { task } = target;
        return {
            title: task.title,
            body: task.body,
            tags: [],
            date: task.taskDate,
            idea: null,
            solution: null,
        };
    }
    const { idea } = target;
    return {
        title: idea.title,
        body: idea.body,
        tags: idea.tags,
        date: '',
        idea,
        solution: idea.solution,
    };
}

/** Creates or edits a note, task or solution. The space comes from the global Personal/Professional selector. */
export function EntryDialog({
    target,
    space,
    knownTags,
    draftKey,
    details,
    solutions,
    companies,
    initialCompany,
    onSaveNote,
    onSaveTask,
    onSaveSolution,
    onSelectTaskSteps,
    onDelete,
    onClose,
    onDraftProtectionChange,
}: EntryDialogProps) {
    const dialogId = useId();
    const [initial] = useState(() => initialValues(target));
    const isNew = target.mode === 'new';
    const dialogRef = useRef<HTMLDialogElement>(null);
    const formRef = useRef<HTMLFormElement>(null);
    const titleRef = useRef<HTMLInputElement>(null);
    const bodyRef = useRef<HTMLTextAreaElement>(null);
    const returnFocusRef = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const isAppleTouchDevice =
        /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isIPhone = /iPhone|iPod/i.test(navigator.userAgent);
    const [type, setType] = useState<EntryType>(target.type);
    const [global, setGlobal] = useState(target.type === 'note' && target.global);
    const choices: TypeChoice[] | null =
        target.mode === 'new' && target.chooseType
            ? space === 'home'
                ? ['note', 'task', 'global', 'solution']
                : ['note', 'task', 'global']
            : null;
    const choice: TypeChoice = type === 'note' && global ? 'global' : type;
    // The draft timer reads the type when it fires, so a restore or type change isn't saved with a stale type.
    const choiceRef = useRef(choice);
    // Notes open on the body, as before; tasks and solutions need a title first.
    const [focusBody] = useState(target.type === 'note');
    const [date, setDate] = useState(initial.date);
    const [solution, setSolution] = useState<string | null>(initial.solution);
    const [companyBase] = useState(initialCompany);
    const [companyAvailable] = useState(companies !== null);
    const [company, setCompany] = useState(companyBase);
    const companyRef = useRef(company);
    const [restoredCompany, setRestoredCompany] = useState(false);
    const [status, setStatus] = useState<IdeaStatus>(() => statusForSolution(initial.solution, initial.idea?.status));
    const [priority, setPriority] = useState<IdeaPriority>(initial.idea?.priority ?? defaultPriority);
    const [formError, setFormError] = useState<string | null>(null);
    const [confirmingEmpty, setConfirmingEmpty] = useState(false);
    const [confirmingClose, setConfirmingClose] = useState(false);
    const [panelOpen, setPanelOpen] = useState(() => isIPhone || readPanelOpen());
    useEffect(() => {
        try {
            localStorage.setItem(PANEL_KEY, panelOpen ? 'open' : 'closed');
        } catch {
            // The panel still toggles; only remembering it fails.
        }
    }, [panelOpen]);
    // Desktop height for this editor only; null fills the screen. Each editor opens at full height.
    const [height, setHeight] = useState<number | null>(null);
    const [resizing, setResizing] = useState(false);
    const applyHeight = (value: number | null) =>
        setHeight(value === null || value >= maxHeight() ? null : clampHeight(value));
    // The top stays fixed; dragging the bottom edge moves only the bottom.
    const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
        const dialog = dialogRef.current;
        if (!dialog || event.button !== 0) return;
        event.preventDefault();
        const handle = event.currentTarget;
        handle.setPointerCapture(event.pointerId);
        const startY = event.clientY;
        const startHeight = dialog.getBoundingClientRect().height;
        let latest = startHeight;
        setResizing(true);
        const move = (moveEvent: PointerEvent) => {
            latest = clampHeight(startHeight + moveEvent.clientY - startY);
            setHeight(latest);
        };
        const end = () => {
            handle.removeEventListener('pointermove', move);
            setResizing(false);
            applyHeight(latest);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', end, { once: true });
        handle.addEventListener('pointercancel', end, { once: true });
    };
    const resizeWithKeys = (event: KeyboardEvent<HTMLDivElement>) => {
        const current = height ?? maxHeight();
        const step = event.shiftKey ? 80 : 20;
        if (event.key === 'ArrowUp') applyHeight(current - step);
        else if (event.key === 'ArrowDown') applyHeight(current + step);
        else if (event.key === 'Home') applyHeight(MIN_HEIGHT);
        else if (event.key === 'End') applyHeight(null);
        else return;
        event.preventDefault();
    };
    const keepEditingRef = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        if (confirmingClose) keepEditingRef.current?.focus({ preventScroll: true });
    }, [confirmingClose]);
    // A new task prefilled from another entry is unsaved work before any edit.
    const prefilled = isNew && target.type === 'task' && Boolean(initial.title.trim() || initial.body.trim());
    const dismissal = useEditorDismissal(dialogRef, prefilled, onDraftProtectionChange);
    const [formDirty, setFormDirty] = useState(false);
    const [bodyText, setBodyText] = useState(initial.body);
    const steps = useMemo(() => countMarkdownTasks(bodyText), [bodyText]);
    const outline = useMemo(() => markdownOutline(bodyText), [bodyText]);
    // Stores the active outline index rather than the caret, so caret moves re-render only when the heading changes.
    const [activeHeading, setActiveHeading] = useState(() => activeOutlineIndex(outline, 0));
    const activeRef = useRef(activeHeading);
    const setActive = (index: number) => {
        activeRef.current = index;
        setActiveHeading(index);
    };
    useEffect(() => {
        const track = () => {
            const textarea = bodyRef.current;
            if (!textarea || document.activeElement !== textarea) return;
            const next = activeOutlineIndex(outline, textarea.selectionStart);
            if (next === activeRef.current) return;
            activeRef.current = next;
            setActiveHeading(next);
        };
        document.addEventListener('selectionchange', track);
        return () => document.removeEventListener('selectionchange', track);
    }, [outline]);
    const jumpTo = (index: number) => {
        const item = outline[index];
        const textarea = bodyRef.current;
        if (!item || !textarea) return;
        if (textarea.hidden) {
            // Preview: scroll to the rendered heading with the same text (the nth one, for repeated names).
            const preview = textarea.parentElement?.querySelector('.markdown-editor-preview');
            const text = plainHeadingText(item.text);
            const repeat = outline.slice(0, index).filter((other) => plainHeadingText(other.text) === text).length;
            const matching = (selector: string) =>
                [...(preview?.querySelectorAll(selector) ?? [])].filter(
                    (element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim() === text
                );
            // Real headings win; bold-only lines are rendered as strong text.
            const target = matching('h1, h2, h3')[repeat] ?? matching('strong')[repeat];
            target?.scrollIntoView({ block: 'start', behavior: 'smooth' });
            return;
        }
        const top = textOffsetTop(textarea, item.offset);
        textarea.focus({ preventScroll: true });
        textarea.setSelectionRange(item.offset, item.offset);
        setActive(activeOutlineIndex(outline, item.offset));
        if (textarea.scrollHeight > textarea.clientHeight) textarea.scrollTo({ top, behavior: 'smooth' });
        else textarea.scrollIntoView({ block: 'start', behavior: 'smooth' });
    };
    // All new entries in a space share one slot that stays fixed while the dialog is open; the draft records its type.
    const slot = isNew ? `new:${space}` : draftKey;
    const storageKey = `${DRAFT_PREFIX}${slot}`;
    // While an offer is unanswered, new edits go to this slot so the offered draft stays as it was.
    const pendingKey = `${storageKey}:pending`;
    const promotePending = () => {
        const pending = readDraft(pendingKey);
        if (pending) writeDraft(storageKey, pending);
        removeDraft(pendingKey);
    };
    const [draftOffer, setDraftOffer] = useState<Draft | null>(() => {
        // Edits made after an offer before a reload are newer than the offered draft, so they replace it.
        promotePending();
        const draft = readDraft(storageKey);
        if (!draft) return null;
        if (!isDraftCurrent(draft.base, details?.updatedAt)) {
            removeDraft(storageKey);
            return null;
        }
        return draft.title !== initial.title ||
            draft.body !== initial.body ||
            draft.tags !== initial.tags.join(', ') ||
            (draft.companyId !== undefined && (!companyAvailable || draft.companyId !== companyBase))
            ? draft
            : null;
    });
    const offerOpen = useRef(draftOffer !== null);
    const closeOffer = () => {
        offerOpen.current = false;
        setDraftOffer(null);
    };
    const draftTimer = useRef<number | undefined>(undefined);
    // Save and Discard remove this entry's drafts, including an unanswered offer's.
    const clearDraft = () => {
        window.clearTimeout(draftTimer.current);
        removeDraft(storageKey);
        removeDraft(pendingKey);
    };
    // Keeps a copy of the text a moment after each edit; only text is kept, the properties reset on restore.
    const saveDraft = () => {
        const form = formRef.current;
        if (!form) return;
        const data = new FormData(form);
        const draft = {
            title: String(data.get('title') ?? ''),
            body: String(data.get('body') ?? ''),
            tags: String(data.get('tags') ?? ''),
            savedAt: new Date().toISOString(),
            kind: choiceRef.current,
            base: details?.updatedAt,
            companyId: companyAvailable || restoredCompany ? companyRef.current : undefined,
        };
        const key = offerOpen.current ? pendingKey : storageKey;
        if (
            draft.title === initial.title &&
            draft.body === initial.body &&
            draft.tags === initial.tags.join(', ') &&
            (draft.companyId === undefined || (companyAvailable && draft.companyId === companyBase))
        )
            removeDraft(key);
        else writeDraft(key, draft);
    };
    const scheduleDraft = () => {
        window.clearTimeout(draftTimer.current);
        draftTimer.current = window.setTimeout(saveDraft, 1500);
    };
    useEffect(() => () => window.clearTimeout(draftTimer.current), []);
    // A type change alone is an edit worth keeping in the draft.
    const firstChoice = useRef(true);
    useEffect(() => {
        choiceRef.current = choice;
        if (firstChoice.current) {
            firstChoice.current = false;
            return;
        }
        if (formRef.current && formEdited(formRef.current)) scheduleDraft();
        // Runs only when the type changes; scheduleDraft reads the current form when it fires.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [choice]);
    const restoreDraft = (draft: Draft) => {
        const form = formRef.current;
        if (!form) return;
        closeOffer();
        removeDraft(pendingKey);
        // A new entry's draft brings back its type when this dialog offers that type.
        if (draft.kind && choices?.includes(draft.kind)) {
            setType(draft.kind === 'global' ? 'note' : draft.kind);
            setGlobal(draft.kind === 'global');
        }
        for (const [name, value] of [
            ['title', draft.title],
            ['body', draft.body],
            ['tags', draft.tags],
        ] as const) {
            const field = form.elements.namedItem(name);
            if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) setFieldValue(field, value);
        }
        setBodyText(draft.body);
        if (draft.companyId !== undefined) {
            setRestoredCompany(true);
            companyRef.current = draft.companyId;
            setCompany(draft.companyId);
        }
        setFormDirty(formEdited(form));
        bodyRef.current?.focus({ preventScroll: true });
    };
    // Unsaved work: edited text, a changed property, or a prefilled new entry such as a duplicate.
    const dirty =
        prefilled ||
        Boolean(target.mode === 'new' && target.duplicateSource) ||
        formDirty ||
        type !== target.type ||
        global !== (target.type === 'note' && target.global) ||
        date !== initial.date ||
        solution !== initial.solution ||
        status !== statusForSolution(initial.solution, initial.idea?.status) ||
        priority !== (initial.idea?.priority ?? defaultPriority);
    const companyDirty = company !== companyBase || (!companyAvailable && restoredCompany);
    const { setProtectedDraft } = dismissal;
    useEffect(() => setProtectedDraft(dirty || companyDirty), [dirty, companyDirty, setProtectedDraft]);
    const limit = limits[type];

    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        const returnFocus = returnFocusRef.current;
        // React ignores autoFocus on forms; set it before showModal to avoid focusing a field on iOS.
        formRef.current?.toggleAttribute('autofocus', isAppleTouchDevice);
        if (dialog && !dialog.open) dialog.showModal();
        if (isAppleTouchDevice) dialog?.focus({ preventScroll: true });
        else (focusBody ? bodyRef : titleRef).current?.focus({ preventScroll: true });
        return () => {
            if (dialog?.open) dialog.close();
            if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
        };
    }, [isAppleTouchDevice, focusBody]);

    const finish = (error: string | null) => {
        if (error) setFormError(error);
        else {
            clearDraft();
            onClose();
        }
    };

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        let title = String(formData.get('title') ?? '').trim();
        const rawBody = String(formData.get('body') ?? '');
        const body = rawBody.trim();
        const tagsText = String(formData.get('tags') ?? '');
        // Switching type keeps the text, which can exceed the new type's limits.
        if (title.length > limit.title) {
            setFormError(`Shorten the title to ${limit.title} characters.`);
            titleRef.current?.focus();
            return;
        }
        if (rawBody.length > limit.body) {
            setFormError(`Shorten the details to ${limit.body} characters.`);
            bodyRef.current?.focus();
            return;
        }
        // Parsed without a cap so every tag is counted; the server rejects the whole entry when a tag is too long.
        const tags = parseTags(tagsText, Number.POSITIVE_INFINITY);
        const tagError =
            type === 'task' ? null : tagProblem(tags, { maxTags: limit.tags, maxTagLength: limit.tagLength });
        if (tagError) {
            setFormError(tagError);
            return;
        }
        if (type === 'note') {
            // A Global note may be only a title; a dated note needs details.
            const empty = global ? !body && !title : !body;
            if (empty) {
                if (isNew) {
                    setFormError(
                        title || tags.length > 0
                            ? 'Write details before saving this note.'
                            : 'Write something before saving this note.'
                    );
                    bodyRef.current?.focus();
                    return;
                }
                if (!confirmingEmpty) {
                    setConfirmingEmpty(true);
                    setFormError('This note has no details. Save again to delete it.');
                    return;
                }
                finish(onDelete());
                return;
            }
            // Global notes are listed by title; without one, the first line becomes the title.
            if (global && !title) title = noteHeading({ title: '', body }).slice(0, noteTitleLimit);
            if (!global && !date) {
                setFormError('Choose a date for this note.');
                return;
            }
            if (!global && !companyAvailable && restoredCompany) {
                setFormError('Reconnect and reopen this editor to restore the company saved in this draft.');
                return;
            }
            finish(
                onSaveNote(
                    { kind: global ? 'global' : space, title, body, tags, entryDate: date ?? localDateKey() },
                    companyAvailable ? company : undefined,
                    companyBase
                )
            );
            return;
        }
        if (!title) {
            setFormError(type === 'task' ? 'Add a title before saving this task.' : 'Add a title before saving.');
            titleRef.current?.focus();
            return;
        }
        if (type === 'task') {
            if (!companyAvailable && restoredCompany) {
                setFormError('Reconnect and reopen this editor to restore the company saved in this draft.');
                return;
            }
            const task = target.mode === 'edit' && target.type === 'task' ? target.task : null;
            finish(
                onSaveTask(
                    {
                        id: task?.id ?? (target.mode === 'new' ? target.id : ''),
                        taskDate: date,
                        category:
                            task?.category ??
                            (target.mode === 'new' && target.type === 'task' ? target.taskCategory : undefined) ??
                            space,
                        title,
                        body: rawBody,
                    },
                    companyAvailable ? company : undefined,
                    companyBase
                )
            );
            return;
        }
        finish(onSaveSolution({ title, body, tags, solution, status, priority }));
    };

    const heading = `${isNew ? 'New' : 'Edit'} ${typeLabels[type].toLowerCase()}`;
    // Closing with unsaved text asks first; Escape, the backdrop and the close button all come here.
    const requestClose = () => {
        if (dismissal.isProtected()) setConfirmingClose(true);
        else {
            // Closing without changes leaves an unanswered offer's draft alone.
            if (!offerOpen.current) clearDraft();
            onClose();
        }
    };
    const discard = () => {
        clearDraft();
        onClose();
    };
    const keepEditing = () => {
        setConfirmingClose(false);
        (focusBody ? bodyRef : titleRef).current?.focus({ preventScroll: true });
    };
    return (
        <dialog
            ref={dialogRef}
            className="dialog-backdrop editor-dialog entry-dialog"
            data-iphone={isIPhone || undefined}
            style={height === null ? undefined : ({ '--entry-height': `${height}px` } as CSSProperties)}
            data-resizing={resizing || undefined}
            aria-labelledby={`${dialogId}-title`}
            tabIndex={-1}
            onKeyDown={(event) => {
                if (event.key !== 'Escape') return;
                event.preventDefault();
                event.stopPropagation();
                if (confirmingClose) keepEditing();
                else requestClose();
            }}
            onCancel={(event) => {
                event.preventDefault();
                requestClose();
            }}
            onClick={(event) => {
                if (event.target === dialogRef.current) requestClose();
            }}
        >
            <form
                ref={formRef}
                className="idea-form entry-form"
                data-type={type}
                tabIndex={isAppleTouchDevice ? -1 : undefined}
                onSubmit={handleSubmit}
                onKeyDown={(event) => {
                    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                        event.preventDefault();
                        formRef.current?.requestSubmit();
                    }
                }}
                onChange={() => {
                    const form = formRef.current;
                    if (!form) return;
                    setConfirmingEmpty(false);
                    setFormDirty(formEdited(form));
                    setBodyText(bodyRef.current?.value ?? '');
                    scheduleDraft();
                }}
            >
                <div className="entry-layout" data-panel={panelOpen ? 'open' : 'closed'}>
                    <div className="entry-main">
                        <div className="entry-header">
                            <div className="entry-context">
                                {global ? (
                                    <span>
                                        <Globe size={13} aria-hidden="true" />
                                        Global
                                    </span>
                                ) : (
                                    <span>
                                        <span className={`wb-dot wb-dot-${space}`} aria-hidden="true" />
                                        {space === 'home' ? 'Personal' : 'Professional'}
                                    </span>
                                )}
                                <span aria-hidden="true">/</span>
                                <h2 id={`${dialogId}-title`}>{heading}</h2>
                            </div>
                            <div className="entry-actions">
                                {target.mode === 'edit' && target.type === 'task' && steps.total > 0 && (
                                    <button
                                        type="button"
                                        className="icon-button"
                                        aria-label="Send steps to new task"
                                        data-tooltip="Send steps to new task"
                                        data-tooltip-pos="bottom-right"
                                        onClick={() => {
                                            const form = formRef.current;
                                            if (!form) return;
                                            const data = new FormData(form);
                                            const title = String(data.get('title') ?? '').trim();
                                            const body = String(data.get('body') ?? '');
                                            if (!title) {
                                                setFormError('Add a title before sending steps.');
                                                titleRef.current?.focus();
                                                return;
                                            }
                                            if (title.length > taskLimits.title || body.length > taskLimits.body) {
                                                setFormError('Shorten the task title or details before sending steps.');
                                                return;
                                            }
                                            window.clearTimeout(draftTimer.current);
                                            saveDraft();
                                            onSelectTaskSteps(target.task, { title, body, taskDate: date });
                                        }}
                                    >
                                        <ListTodo size={16} aria-hidden="true" />
                                    </button>
                                )}
                                <button
                                    type="submit"
                                    className="icon-button entry-save"
                                    data-dirty={dirty}
                                    aria-label="Save"
                                    data-tooltip="Save (Ctrl+Enter)"
                                    data-tooltip-pos="bottom-right"
                                >
                                    <Save size={16} aria-hidden="true" />
                                </button>
                                <button
                                    type="button"
                                    className="icon-button entry-panel-toggle"
                                    aria-label={panelOpen ? 'Hide properties' : 'Show properties'}
                                    aria-expanded={panelOpen}
                                    aria-controls={`${dialogId}-properties`}
                                    data-tooltip={panelOpen ? 'Hide properties' : 'Show properties'}
                                    data-tooltip-pos="bottom-right"
                                    onClick={() => setPanelOpen((open) => !open)}
                                >
                                    {panelOpen ? (
                                        <PanelRightClose size={16} aria-hidden="true" />
                                    ) : (
                                        <PanelRightOpen size={16} aria-hidden="true" />
                                    )}
                                </button>
                                <button
                                    type="button"
                                    className="icon-button dialog-close"
                                    aria-label="Close"
                                    data-tooltip="Close"
                                    data-tooltip-pos="bottom-right"
                                    onClick={requestClose}
                                >
                                    <X size={17} aria-hidden="true" />
                                </button>
                            </div>
                            {confirmingClose && (
                                <div
                                    className="entry-discard"
                                    role="alertdialog"
                                    aria-labelledby={`${dialogId}-discard`}
                                >
                                    <p id={`${dialogId}-discard`}>Discard unsaved changes?</p>
                                    <div className="entry-discard-actions">
                                        <button
                                            ref={keepEditingRef}
                                            type="button"
                                            className="secondary-button"
                                            onClick={keepEditing}
                                        >
                                            Keep editing
                                        </button>
                                        <button type="button" className="danger-button" onClick={discard}>
                                            Discard
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                        <label className="sr-only" htmlFor={`${dialogId}-input`}>
                            Title
                        </label>
                        <input
                            id={`${dialogId}-input`}
                            ref={titleRef}
                            className="entry-title-input"
                            name="title"
                            type="text"
                            placeholder="Untitled"
                            autoComplete="off"
                            maxLength={limit.title}
                            defaultValue={initial.title}
                            onKeyDown={(event) => {
                                if (event.key === 'Tab' && !event.shiftKey && target.mode === 'new') {
                                    event.preventDefault();
                                    bodyRef.current?.focus();
                                    return;
                                }
                                // Enter moves on to the details; Ctrl+Enter still saves.
                                if (event.key !== 'Enter' || event.ctrlKey || event.metaKey || event.shiftKey) return;
                                event.preventDefault();
                                bodyRef.current?.focus();
                            }}
                        />
                        {draftOffer && (
                            <div className="entry-draft" role="status">
                                <span>
                                    Unsaved changes from {formatDraftTime(draftOffer.savedAt)} were kept on this device.
                                </span>
                                <button
                                    type="button"
                                    className="entry-draft-restore"
                                    onClick={() => restoreDraft(draftOffer)}
                                >
                                    Restore
                                </button>
                                <button
                                    type="button"
                                    className="entry-draft-dismiss"
                                    onClick={() => {
                                        // The edits made since the offer become the draft; the offered one is dropped.
                                        removeDraft(storageKey);
                                        promotePending();
                                        closeOffer();
                                    }}
                                >
                                    Dismiss
                                </button>
                            </div>
                        )}
                        {formError && (
                            <p className="dialog-error entry-error" role="alert">
                                {formError}
                            </p>
                        )}
                        <MarkdownNoteEditor
                            label="Details"
                            bodyRef={bodyRef}
                            name="body"
                            maxLength={limit.body}
                            defaultValue={initial.body}
                            compact
                        />
                    </div>
                    <div
                        className="entry-side"
                        id={`${dialogId}-properties`}
                        aria-label="Properties"
                        role="group"
                        inert={!panelOpen}
                    >
                        <div className="entry-props">
                            {choices && (
                                <div className="entry-prop">
                                    <span className="k">Type</span>
                                    <SelectField
                                        ariaLabel="Type"
                                        icon={choiceIcons[choice]}
                                        className="chip-select"
                                        value={choice}
                                        options={choices.map((option) => ({
                                            value: option,
                                            label: choiceLabels[option],
                                            icon: choiceIcons[option],
                                        }))}
                                        onChange={(next) => {
                                            const option = next as TypeChoice;
                                            setType(option === 'global' ? 'note' : option);
                                            setGlobal(option === 'global');
                                            setFormError(null);
                                            setConfirmingEmpty(false);
                                        }}
                                    />
                                </div>
                            )}
                            {type === 'solution' && (
                                <div className="entry-prop">
                                    <span className="k">Solution</span>
                                    <SelectField
                                        ariaLabel="Solution"
                                        icon={Boxes}
                                        className="chip-select"
                                        value={solution ?? ''}
                                        options={[
                                            { value: '', label: 'No solution' },
                                            ...solutionOptions(solutions, solution),
                                        ]}
                                        onChange={(next) => {
                                            const selected = next || null;
                                            setSolution(selected);
                                            setStatus(statusForSolution(selected, status));
                                        }}
                                    />
                                </div>
                            )}
                            {(type === 'task' || (type === 'note' && !global)) && (
                                <div className="entry-prop">
                                    <span className="k">Company</span>
                                    {companyAvailable && companies ? (
                                        <SelectField
                                            ariaLabel="Company"
                                            icon={Building2}
                                            className="chip-select"
                                            value={company ?? ''}
                                            options={[
                                                { value: '', label: 'No company' },
                                                ...companies
                                                    .filter((item) => !item.archived || item.id === companyBase)
                                                    .map((item) => ({
                                                        value: item.id,
                                                        label: `${item.name}${item.archived ? ' (archived)' : ''}`,
                                                    })),
                                            ]}
                                            onChange={(value) => {
                                                companyRef.current = value || null;
                                                setCompany(value || null);
                                                scheduleDraft();
                                            }}
                                        />
                                    ) : (
                                        <span>{isNew ? 'Default applied when synced' : 'Unavailable offline'}</span>
                                    )}
                                </div>
                            )}
                            {(type === 'task' || (type === 'note' && !global)) && (
                                <div className="entry-prop">
                                    <span className="k">Date</span>
                                    <DateField
                                        label="Date"
                                        value={date ?? localDateKey()}
                                        empty={date === null}
                                        onChange={isNew || type === 'task' ? setDate : undefined}
                                        onClear={type === 'task' ? () => setDate(null) : undefined}
                                    />
                                </div>
                            )}
                            {/* Status only applies to a solution entry linked to a solution. */}
                            {type === 'solution' && solution !== null && (
                                <div className="entry-prop">
                                    <span className="k">Status</span>
                                    <SelectField
                                        ariaLabel="Status"
                                        icon={CircleDot}
                                        className="chip-select"
                                        value={status}
                                        options={statusOptions}
                                        onChange={(next) => setStatus(next as IdeaStatus)}
                                    />
                                </div>
                            )}
                            {type === 'solution' && (
                                <div className="entry-prop">
                                    <span className="k">Priority</span>
                                    <SelectField
                                        ariaLabel="Priority"
                                        className="chip-select"
                                        value={priority}
                                        options={priorityOptions}
                                        onChange={(next) => setPriority(next as IdeaPriority)}
                                    />
                                </div>
                            )}
                            {/* Tasks have no tags; the field stays mounted so switching type keeps its text. */}
                            <div className="entry-prop" hidden={type === 'task'}>
                                <span className="k" aria-hidden="true">
                                    Tags
                                </span>
                                <TagInput
                                    defaultValue={initial.tags.join(', ')}
                                    maxTags={limit.tags}
                                    maxTagLength={limit.tagLength}
                                    knownTags={knownTags}
                                />
                            </div>
                        </div>
                        {outline.length > 1 && (
                            <nav className="entry-outline" aria-label="Outline">
                                <span className="k" aria-hidden="true">
                                    Outline
                                </span>
                                {outline.map((item, index) => (
                                    <button
                                        key={`${item.offset}-${item.text}`}
                                        type="button"
                                        data-sub={item.sub || undefined}
                                        aria-current={index === activeHeading ? 'location' : undefined}
                                        title={item.text}
                                        onClick={() => jumpTo(index)}
                                    >
                                        {item.text}
                                    </button>
                                ))}
                            </nav>
                        )}
                        <dl className="entry-details" aria-label="Details">
                            {details?.createdAt && (
                                <div>
                                    <dt>Created</dt>
                                    <dd>{formatStamp(details.createdAt)}</dd>
                                </div>
                            )}
                            {details?.updatedAt && (
                                <div>
                                    <dt>Edited</dt>
                                    <dd>{formatStamp(details.updatedAt)}</dd>
                                </div>
                            )}
                            <div>
                                <dt>Words</dt>
                                <dd>{wordCount(bodyText).toLocaleString()}</dd>
                            </div>
                            {steps.total > 0 && (
                                <div>
                                    <dt>Steps</dt>
                                    <dd>
                                        {steps.checked} of {steps.total}
                                    </dd>
                                </div>
                            )}
                        </dl>
                    </div>
                </div>
            </form>
            <div
                className="entry-height-handle"
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize editor height"
                aria-valuemin={MIN_HEIGHT}
                aria-valuenow={height ?? undefined}
                tabIndex={0}
                onPointerDown={startResize}
                onDoubleClick={() => applyHeight(null)}
                onKeyDown={resizeWithKeys}
            />
        </dialog>
    );
}

const setNativeValue = (input: HTMLInputElement, value: string) => {
    // Uses the prototype setter so React's change tracking sees the update as user input.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
};

/**
 * Tags as chips. A hidden field named "tags" holds the chips and any unfinished tag as comma-separated text, so
 * saving, drafts and unsaved-change checks read it like a text field. Suggestions come from tags already in use.
 */
function TagInput({
    defaultValue,
    maxTags,
    maxTagLength,
    knownTags,
}: {
    defaultValue: string;
    maxTags: number;
    maxTagLength: number;
    knownTags: string[];
}) {
    const inputRef = useRef<HTMLInputElement>(null);
    const valueRef = useRef<HTMLInputElement>(null);
    const writing = useRef(false);
    const listId = useId();
    const [chips, setChips] = useState(() => parseTags(defaultValue, maxTags));
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);
    const [notice, setNotice] = useState('');
    const needle = query.trim().toLocaleLowerCase();
    const taken = new Set(chips.map((tag) => tag.toLocaleLowerCase()));
    const matches = needle
        ? knownTags
              .filter((tag) => {
                  const key = tag.toLocaleLowerCase();
                  return key !== needle && key.includes(needle) && !taken.has(key);
              })
              .sort(
                  (a, b) =>
                      Number(!a.toLocaleLowerCase().startsWith(needle)) -
                          Number(!b.toLocaleLowerCase().startsWith(needle)) || a.localeCompare(b)
              )
              .slice(0, 6)
        : [];
    // A tag that isn't in use yet is offered last, so a new tag is a clear choice rather than a near-miss.
    const fresh = query.trim();
    const creating =
        Boolean(needle) && !taken.has(needle) && !knownTags.some((tag) => tag.toLocaleLowerCase() === needle);
    const options = creating ? [...matches, fresh] : matches;
    const showing = open && options.length > 0;

    const sync = (nextChips: string[], nextQuery: string) => {
        setChips(nextChips);
        setQuery(nextQuery);
        const field = valueRef.current;
        if (!field) return;
        writing.current = true;
        setNativeValue(field, [...nextChips, nextQuery.trim()].filter(Boolean).join(', '));
        writing.current = false;
    };
    const add = (tags: string[], rest = '') => {
        let next = chips;
        let refusal = '';
        for (const tag of tags.map((part) => part.trim()).filter(Boolean)) {
            if (tag.length > maxTagLength) {
                refusal = `Tags can be up to ${maxTagLength} characters.`;
                break;
            }
            if (next.some((known) => known.toLocaleLowerCase() === tag.toLocaleLowerCase())) continue;
            if (next.length >= maxTags) {
                refusal = 'Tag limit reached';
                break;
            }
            next = parseTags([...next, tag].join(','), maxTags);
        }
        sync(next, rest);
        setNotice(refusal);
        setOpen(false);
        setActive(0);
    };
    const remove = (index: number) => {
        sync(
            chips.filter((_, at) => at !== index),
            query
        );
        inputRef.current?.focus();
    };
    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (showing && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            setActive((index) => (index + step + options.length) % options.length);
        } else if (showing && (event.key === 'Enter' || event.key === 'Tab')) {
            event.preventDefault();
            add([options[active]]);
        } else if ((event.key === 'Enter' || event.key === ',') && query.trim()) {
            event.preventDefault();
            add([query]);
        } else if (event.key === 'Backspace' && !query && chips.length && event.currentTarget.selectionStart === 0) {
            event.preventDefault();
            remove(chips.length - 1);
        } else if (showing && event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
        }
    };
    const highlight = (tag: string) => {
        const start = tag.toLocaleLowerCase().indexOf(needle);
        return (
            <>
                {tag.slice(0, start)}
                <mark>{tag.slice(start, start + needle.length)}</mark>
                {tag.slice(start + needle.length)}
            </>
        );
    };

    return (
        <div className="entry-tag-field">
            <div
                className="entry-tags-input"
                onMouseDown={(event) => {
                    if (event.target === event.currentTarget) {
                        event.preventDefault();
                        inputRef.current?.focus();
                    }
                }}
            >
                {chips.map((tag, index) => (
                    <span key={tag} className="entry-tag-chip">
                        {tag}
                        <button type="button" aria-label={`Remove tag ${tag}`} onClick={() => remove(index)}>
                            <X size={11} aria-hidden="true" />
                        </button>
                    </span>
                ))}
                <input
                    ref={inputRef}
                    type="text"
                    aria-label="Tags"
                    placeholder={chips.length ? '' : 'Add tags'}
                    autoComplete="off"
                    role="combobox"
                    aria-autocomplete="list"
                    aria-expanded={showing}
                    aria-controls={showing ? listId : undefined}
                    aria-activedescendant={showing ? `${listId}-${active}` : undefined}
                    value={query}
                    onChange={(event) => {
                        const parts = event.currentTarget.value.split(',');
                        setNotice('');
                        if (parts.length > 1) add(parts.slice(0, -1), parts[parts.length - 1].trimStart());
                        else {
                            sync(chips, parts[0]);
                            setOpen(true);
                            setActive(0);
                        }
                    }}
                    onKeyDown={onKeyDown}
                    onBlur={() => {
                        setOpen(false);
                        if (query.trim()) add([query]);
                    }}
                />
            </div>
            <span className="field-hint" role="status">
                {notice}
            </span>
            <input
                ref={valueRef}
                type="text"
                name="tags"
                hidden
                tabIndex={-1}
                aria-hidden="true"
                defaultValue={defaultValue}
                onInput={(event) => {
                    // A restored draft writes this field directly; show its tags as chips.
                    if (writing.current) return;
                    setChips(parseTags(event.currentTarget.value, maxTags));
                    setQuery('');
                }}
            />
            {showing && (
                <ul id={listId} className="entry-tag-suggestions" role="listbox" aria-label="Tag suggestions">
                    {options.map((tag, index) => {
                        const isNew = creating && index === options.length - 1;
                        return (
                            <li
                                key={isNew ? `new:${tag}` : tag}
                                id={`${listId}-${index}`}
                                role="option"
                                className={isNew ? 'entry-tag-new' : undefined}
                                aria-selected={index === active}
                                onMouseDown={(event) => {
                                    event.preventDefault();
                                    add([tag]);
                                }}
                                onMouseEnter={() => setActive(index)}
                            >
                                {isNew ? (
                                    <>
                                        <Plus size={13} aria-hidden="true" />
                                        Add “{tag}”
                                    </>
                                ) : (
                                    highlight(tag)
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}
