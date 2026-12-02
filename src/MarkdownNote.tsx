import {
    Children,
    createContext,
    isValidElement,
    useCallback,
    useContext,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import type { ChangeEvent, CSSProperties, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import type { Root, RootContent } from 'mdast';
import type { Plugin } from 'unified';
import { ArrowRight, ChevronDown, Ellipsis, ImagePlus, Info, Plus } from 'lucide-react';
import { LocalImageThumbnail } from './LocalImageThumbnail';
import { OneDriveThumbnail } from './OneDriveThumbnail';
import { imageLinkMarkdown, oneDriveImageUrl } from './oneDriveLinks';
import { localImageAccept, localImageFiles, localImageUrl, uploadImage } from './localImages';
import { countMarkdownTasks, markdownTaskState, setMarkdownTaskState } from './markdownTasks';
import { continueMarkdownList, indentMarkdown, markdownIndentDepth } from './markdownIndent';
import { cleanPastedList, linkFromPaste } from './markdownPaste';

interface NoteSection {
    type: 'noteSection';
    data: { hName: 'section' };
    children: RootContent[];
}

declare module 'mdast' {
    interface RootContentMap {
        noteSection: NoteSection;
    }
}

function textifyHtml(node: RootContent, inTask = false): RootContent {
    if (node.type === 'html')
        return { type: 'text', value: inTask && node.value === '<!-- workbench:skipped -->' ? '' : node.value };
    const task = node.type === 'listItem' ? typeof node.checked === 'boolean' : inTask;
    if ('children' in node) node.children = node.children.map((child) => textifyHtml(child, task));
    return node;
}

export const remarkNoteSections: Plugin<[], Root> = () => (tree) => {
    const children: RootContent[] = [];
    let section: NoteSection | undefined;

    for (const original of tree.children) {
        const node = textifyHtml(original);
        if (node.type === 'definition') {
            children.push(node);
            continue;
        }

        if (node.type === 'heading' && node.depth <= 2) {
            section = undefined;
            if (node.depth === 2) {
                section = { type: 'noteSection', data: { hName: 'section' }, children: [node] };
                children.push(section);
            } else {
                children.push(node);
            }
            continue;
        }

        if (section) section.children.push(node);
        else children.push(node);
    }

    tree.children = children;
};

export function allowedMarkdownUrl(url: string, key: string): string {
    if (localImageUrl(url)) return url;
    const match = /^([a-z][a-z\d+.-]*):/i.exec(url.trim());
    if (!match) return '';
    const protocol = `${match[1].toLowerCase()}:`;
    const allowed = key === 'href' ? ['http:', 'https:', 'mailto:'] : ['http:', 'https:'];
    return allowed.includes(protocol) ? url : '';
}

/** A request from outside the note to expand or collapse every section; `seq` changes on each request. */
export interface SectionCommand {
    expanded: boolean;
    seq: number;
}

const SectionCommandContext = createContext<SectionCommand | null>(null);

/** Wraps a section's heading and body with something beside it, such as its commentary rail. */
export type SectionAside = (
    heading: string,
    content: ReactNode,
    section: { expanded: boolean; setExpanded: (expanded: boolean) => void }
) => ReactNode;
const SectionAsideContext = createContext<SectionAside | null>(null);

/** The plain text of rendered Markdown children, for naming a section. */
function textOf(node: ReactNode): string {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join('');
    if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
    return '';
}

/** Counts the `## ` headings that become collapsible sections. */
export function countNoteSections(body: string): number {
    return body.match(/^## \S/gm)?.length ?? 0;
}

function CollapsibleSection({ children }: { children?: ReactNode }) {
    const command = useContext(SectionCommandContext);
    const aside = useContext(SectionAsideContext);
    const [expanded, setExpanded] = useState(command?.expanded ?? true);
    const [appliedSeq, setAppliedSeq] = useState(command?.seq ?? 0);
    // Only sections someone has opened or closed animate, so a page load never folds every section open.
    const [folds, setFolds] = useState(false);
    const foldTo = (value: boolean) => {
        setFolds(true);
        setExpanded(value);
    };
    if (command && command.seq !== appliedSeq) {
        setAppliedSeq(command.seq);
        setFolds(true);
        setExpanded(command.expanded);
    }
    const headingId = `note-section-heading-${useId()}`;
    const regionId = `note-section-body-${useId()}`;
    const items = Children.toArray(children);
    const [heading, ...body] = items;

    if (!isValidElement<{ children?: ReactNode }>(heading) || heading.type !== 'h2') {
        return <section>{children}</section>;
    }

    const content = (
        <>
            <h2 className="markdown-section-heading" id={headingId}>
                <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={regionId}
                    onClick={() => foldTo(!expanded)}
                >
                    {heading.props.children}
                    <ChevronDown size={16} aria-hidden="true" />
                </button>
            </h2>
            <div
                id={regionId}
                role="region"
                aria-labelledby={headingId}
                hidden={!expanded}
                data-folds={folds || undefined}
            >
                {body}
            </div>
        </>
    );
    return (
        <section className="markdown-section">
            {aside ? aside(textOf(heading.props.children), content, { expanded, setExpanded: foldTo }) : content}
        </section>
    );
}

interface HastLike {
    type: string;
    tagName?: string;
    value?: string;
    children?: HastLike[];
    position?: { start: { offset?: number } };
}

/** The item's own words for its checkbox label, without nested lists. */
function taskItemLabel(node: HastLike | undefined): string {
    if (!node) return '';
    if (node.type === 'text') return node.value ?? '';
    if (node.tagName === 'ul' || node.tagName === 'ol' || node.tagName === 'input') return '';
    return (node.children ?? []).map(taskItemLabel).join('').trim();
}

function MarkdownListItem({
    node,
    className,
    body,
    onBodyChange,
    cycleSkipped,
    children,
}: {
    node?: HastLike;
    className?: string;
    body: string;
    onBodyChange?: (body: string, checklistComplete: boolean) => void;
    cycleSkipped?: boolean;
    children?: ReactNode;
}) {
    if (!className?.split(' ').includes('task-list-item')) return <li className={className}>{children}</li>;
    const items = Children.toArray(children);
    const boxIndex = items.findIndex(
        (child) => isValidElement<{ type?: string }>(child) && child.props.type === 'checkbox'
    );
    const box = items[boxIndex];
    const checked = isValidElement<{ checked?: boolean }>(box) && Boolean(box.props.checked);
    const rest = items.filter((_, index) => index !== boxIndex);
    const isList = (child: ReactNode) => isValidElement(child) && (child.type === 'ul' || child.type === 'ol');
    const own = rest.filter((child) => !isList(child));
    const nested = rest.filter(isList);
    const offset = node?.position?.start.offset;
    const editable = Boolean(onBodyChange) && offset !== undefined;
    const state = offset === undefined ? (checked ? 'complete' : 'open') : markdownTaskState(body, offset);
    const Text = own.some((child) => isValidElement(child) && child.type === 'p') ? 'div' : 'span';
    return (
        <li className={className} data-checked={checked} data-task-state={state}>
            <input
                type="checkbox"
                className="markdown-task-checkbox"
                checked={state === 'complete'}
                ref={(element) => {
                    if (element) element.indeterminate = state === 'skipped';
                }}
                disabled={!editable}
                readOnly={!editable}
                aria-label={taskItemLabel(node) || 'Checklist item'}
                aria-description={
                    cycleSkipped
                        ? `${state}; activate to ${state === 'open' ? 'complete' : state === 'complete' ? 'skip' : 'reopen'}`
                        : undefined
                }
                onClick={(event) => event.stopPropagation()}
                onChange={(event) => {
                    if (!editable || offset === undefined) return;
                    const nextState = cycleSkipped
                        ? state === 'open'
                            ? 'complete'
                            : state === 'complete'
                              ? 'skipped'
                              : 'open'
                        : event.target.checked
                          ? 'complete'
                          : 'open';
                    const next = setMarkdownTaskState(body, offset, nextState);
                    if (next !== null && next !== body) {
                        const counts = countMarkdownTasks(next);
                        onBodyChange?.(next, counts.total > 0 && counts.checked === counts.total);
                    }
                }}
            />
            <Text className="markdown-task-text">{own}</Text>
            {nested}
        </li>
    );
}

const MarkdownBodyChangeContext = createContext<((body: string, checklistComplete: boolean) => void) | undefined>(
    undefined
);
const MarkdownCycleSkippedContext = createContext(false);

export function MarkdownNoteBody({
    body,
    className = 'markdown-body',
    onBodyChange,
    cycleSkipped = false,
    sectionCommand = null,
    sectionAside = null,
}: {
    body: string;
    className?: string;
    /** When given, task-list checkboxes are clickable and report the updated Markdown. */
    onBodyChange?: (body: string, checklistComplete: boolean) => void;
    cycleSkipped?: boolean;
    /** Expands or collapses every section when its `seq` changes. */
    sectionCommand?: SectionCommand | null;
    /** Renders each `## ` section through this, for example to add a commentary rail. */
    sectionAside?: SectionAside | null;
}) {
    const components = useMemo<Components>(
        () => ({
            p: ({ children }) => {
                const parts = Children.toArray(children).filter((part) => typeof part !== 'string' || part.trim());
                const label = parts.length === 1 && isValidElement(parts[0]) && parts[0].type === 'strong';
                const labelPrefix =
                    parts.length > 1 &&
                    isValidElement(parts[0]) &&
                    parts[0].type === 'strong' &&
                    isValidElement(parts[1]) &&
                    parts[1].type === 'br';
                return (
                    <p className={label ? 'markdown-label' : labelPrefix ? 'markdown-label-prefix' : undefined}>
                        {children}
                    </p>
                );
            },
            li: function ListItem({ node, className: itemClass, children }) {
                const onChange = useContext(MarkdownBodyChangeContext);
                const allowSkipped = useContext(MarkdownCycleSkippedContext);
                return (
                    <MarkdownListItem
                        node={node}
                        className={itemClass}
                        body={body}
                        onBodyChange={onChange}
                        cycleSkipped={allowSkipped}
                    >
                        {children}
                    </MarkdownListItem>
                );
            },
            a: ({ href, children }) => {
                const safeHref = allowedMarkdownUrl(href ?? '', 'href');
                const label = typeof children === 'string' ? children : Children.toArray(children).join('');
                if (localImageUrl(safeHref)) return <LocalImageThumbnail href={safeHref} label={label} />;
                if (oneDriveImageUrl(safeHref)) return <OneDriveThumbnail href={safeHref} label={label} />;
                return safeHref ? (
                    <a href={safeHref} target="_blank" rel="noopener noreferrer">
                        {children}
                    </a>
                ) : (
                    <span>{children}</span>
                );
            },
            section: CollapsibleSection,
        }),
        [body]
    );
    return (
        <MarkdownBodyChangeContext.Provider value={onBodyChange}>
            <MarkdownCycleSkippedContext.Provider value={cycleSkipped}>
                <SectionAsideContext.Provider value={sectionAside}>
                    <SectionCommandContext.Provider value={sectionCommand}>
                        <div className={className}>
                            <ReactMarkdown
                                remarkPlugins={[remarkGfm, remarkBreaks, remarkNoteSections]}
                                urlTransform={allowedMarkdownUrl}
                                components={components}
                            >
                                {body}
                            </ReactMarkdown>
                        </div>
                    </SectionCommandContext.Provider>
                </SectionAsideContext.Provider>
            </MarkdownCycleSkippedContext.Provider>
        </MarkdownBodyChangeContext.Provider>
    );
}

export function ExpandableMarkdownBody({
    body,
    id,
    className,
    onBodyChange,
}: {
    body: string;
    id: string;
    className: string;
    onBodyChange?: (body: string) => void;
}) {
    const containerRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        const container = containerRef.current;
        const content = contentRef.current;
        if (!container || !content) return;
        const measure = () => {
            const bounds = content.getBoundingClientRect();
            const style = getComputedStyle(container);
            const limit = parseFloat(style.lineHeight) * Number(style.getPropertyValue('--details-lines'));
            const range = document.createRange();
            const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
            const rects: DOMRect[] = [];
            while (walker.nextNode()) {
                if (!walker.currentNode.textContent?.trim()) continue;
                range.selectNodeContents(walker.currentNode);
                rects.push(...range.getClientRects());
            }
            for (const image of content.querySelectorAll('img, svg')) rects.push(image.getBoundingClientRect());
            let cutoff = Math.min(limit, bounds.height);
            // Stop before any line or image crossing the compact preview's bottom edge.
            for (const rect of rects.sort((a, b) => b.bottom - a.bottom)) {
                const top = rect.top - bounds.top;
                const bottom = rect.bottom - bounds.top;
                if (top < cutoff && bottom > cutoff) cutoff = Math.max(0, top);
            }
            container.style.setProperty('--details-height', `${bounds.height}px`);
            container.style.setProperty('--details-collapsed-height', `${Math.floor(cutoff)}px`);
            container.dataset.truncated = String(bounds.height - Math.floor(cutoff) > 1);
        };
        measure();
        // Establish the measured preview height before enabling expansion transitions.
        container.getBoundingClientRect();
        container.dataset.measured = 'true';
        const observer = new ResizeObserver(measure);
        observer.observe(content);
        return () => observer.disconnect();
    }, [body]);

    return (
        <>
            <div ref={containerRef} id={id} className={className}>
                <div ref={contentRef} className="expandable-markdown-content">
                    <MarkdownNoteBody body={body} onBodyChange={onBodyChange} />
                </div>
            </div>
            <span className="details-more" aria-hidden="true">
                <Ellipsis size={14} />
            </span>
        </>
    );
}

const markdownExamples = [
    ['Heading', '# Heading'],
    ['Section', '## Section'],
    ['Bold / italic', '**bold** / *italic*'],
    ['Bullet list', '- item'],
    ['Numbered list', '1. item'],
    ['Link', '[text](https://example.com)'],
    ['Divider', '---'],
    ['Quote', '> quote'],
    ['Inline code', '`code`'],
    ['Code block', '```\ncode\n```'],
    ['Checkbox', '- [ ] to do\n- [x] done'],
    ['Table', '| A | B |\n| --- | --- |\n| 1 | 2 |'],
] as const;

function MarkdownSyntaxHelp({ label, labelId }: { label: string; labelId: string }) {
    const [open, setOpen] = useState(false);
    const [pinned, setPinned] = useState(false);
    const [position, setPosition] = useState<CSSProperties>({ visibility: 'hidden' });
    const [portalTarget, setPortalTarget] = useState<Element | null>(null);
    const wrapperRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const pointerInside = useRef(false);
    const helpId = useId();

    const place = useCallback(() => {
        const rect = triggerRef.current?.getBoundingClientRect();
        if (!rect) return;
        const width = Math.min(360, window.innerWidth - 16);
        const below = window.innerHeight - rect.bottom - 8;
        const above = rect.top - 8;
        const openUp = below < 240 && above > below;
        setPosition({
            left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
            maxHeight: Math.max(0, openUp ? above : below),
            ...(openUp ? { bottom: window.innerHeight - rect.top } : { top: rect.bottom }),
        });
    }, []);

    useLayoutEffect(() => {
        setPortalTarget(triggerRef.current?.closest('dialog') ?? document.body);
    }, []);

    useLayoutEffect(() => {
        if (open) place();
    }, [open, place]);

    useEffect(() => {
        if (!open) return;
        const handlePointerDown = (event: PointerEvent) => {
            if (
                event.target instanceof Node &&
                (wrapperRef.current?.contains(event.target) || panelRef.current?.contains(event.target))
            )
                return;
            setOpen(false);
            setPinned(false);
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
            setPinned(false);
        };
        const handleScroll = (event: Event) => {
            if (!(event.target instanceof Node) || !panelRef.current?.contains(event.target)) place();
        };
        document.addEventListener('pointerdown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown, true);
        window.addEventListener('scroll', handleScroll, true);
        window.addEventListener('resize', place);
        return () => {
            document.removeEventListener('pointerdown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown, true);
            window.removeEventListener('scroll', handleScroll, true);
            window.removeEventListener('resize', place);
        };
    }, [open, place]);

    const handlePointerLeave = (event: ReactPointerEvent<HTMLDivElement>) => {
        const next = event.relatedTarget;
        if (next instanceof Node && (wrapperRef.current?.contains(next) || panelRef.current?.contains(next))) return;
        pointerInside.current = false;
        if (event.pointerType !== 'touch' && !pinned && !wrapperRef.current?.contains(document.activeElement))
            setOpen(false);
    };

    const panel = (
        <div
            ref={panelRef}
            id={helpId}
            className="markdown-help"
            role="tooltip"
            hidden={!open}
            style={position}
            onPointerEnter={() => {
                pointerInside.current = true;
            }}
            onPointerLeave={handlePointerLeave}
        >
            <strong>Markdown syntax</strong>
            <dl>
                {markdownExamples.map(([name, syntax]) => (
                    <div key={name}>
                        <dt>{name}</dt>
                        <dd>
                            <code>{syntax}</code>
                        </dd>
                    </div>
                ))}
            </dl>
            <p>Leave a blank line around a divider. A level 2 heading creates a collapsible section.</p>
            <p>Start a line with - [ ] for a checkbox. Tick it on the saved card; it saves as - [x].</p>
        </div>
    );

    return (
        <div
            ref={wrapperRef}
            className="markdown-help-wrap"
            onPointerEnter={() => {
                pointerInside.current = true;
            }}
            onPointerLeave={handlePointerLeave}
            onBlur={(event) => {
                const next = event.relatedTarget;
                if (next instanceof Node && (event.currentTarget.contains(next) || panelRef.current?.contains(next)))
                    return;
                if (next === null && pointerInside.current) return;
                setOpen(false);
                setPinned(false);
            }}
        >
            <div className="markdown-editor-label">
                <span className="field-label" id={labelId}>
                    {label}
                </span>
                <button
                    ref={triggerRef}
                    type="button"
                    className="markdown-help-trigger"
                    aria-label="Markdown syntax help"
                    aria-describedby={helpId}
                    aria-controls={helpId}
                    aria-expanded={open}
                    onPointerEnter={(event) => {
                        if (event.pointerType !== 'touch') setOpen(true);
                    }}
                    onFocus={() => setOpen(true)}
                    onClick={() => {
                        setOpen(!pinned);
                        setPinned(!pinned);
                    }}
                >
                    <Info size={16} aria-hidden="true" />
                </button>
            </div>
            {portalTarget ? createPortal(panel, portalTarget) : panel}
        </div>
    );
}

export function MarkdownNoteEditor({
    label,
    bodyRef,
    name,
    maxLength,
    defaultValue,
    onChange,
    compact = false,
}: {
    label: string;
    bodyRef: RefObject<HTMLTextAreaElement | null>;
    name: string;
    maxLength: number;
    defaultValue: string;
    onChange?: (event: ChangeEvent<HTMLTextAreaElement>) => void;
    /** Icon-only toolbar inside the editor box, with the label kept for screen readers. */
    compact?: boolean;
}) {
    const [mode, setMode] = useState<'edit' | 'preview'>('edit');
    const [previewBody, setPreviewBody] = useState(defaultValue);
    const [sectionError, setSectionError] = useState('');
    const [uploading, setUploading] = useState(false);
    const imageInput = useRef<HTMLInputElement>(null);
    const uploadController = useRef<AbortController | null>(null);
    const [indentDepth, setIndentDepth] = useState(() => markdownIndentDepth(defaultValue, 0));
    const leaveOnTab = useRef(false);
    const labelId = useId();
    const indentHintId = useId();
    const style = { '--segment-index': mode === 'edit' ? 0 : 1 } as CSSProperties & {
        '--segment-index': number;
    };

    useEffect(() => () => uploadController.current?.abort(), []);

    const showPreview = () => {
        setPreviewBody(bodyRef.current?.value ?? '');
        setMode('preview');
    };

    const insertSection = () => {
        const textarea = bodyRef.current;
        if (!textarea) return;
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const prefix = start > 0 && textarea.value[start - 1] !== '\n' ? '\n' : '';
        const insertion = `${prefix}## Section title\n`;
        if (textarea.value.length - (end - start) + insertion.length > maxLength) {
            setSectionError('Remove some text before adding a section.');
            return;
        }
        textarea.setRangeText(insertion, start, end, 'end');
        setSectionError('');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        textarea.focus();
    };

    const insertImageLink = (label: string, url: string) => {
        const textarea = bodyRef.current;
        if (!textarea) throw new Error('The text editor is unavailable. Close and reopen this editor.');
        textarea.focus();
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const prefix = start > 0 && textarea.value[start - 1] !== '\n' ? '\n' : '';
        const suffix = end < textarea.value.length && textarea.value[end] === '\n' ? '' : '\n';
        const insertion = `${prefix}${imageLinkMarkdown(label, url)}${suffix}`;
        if (textarea.value.length - (end - start) + insertion.length > maxLength) {
            throw new Error('Remove some text before adding an image.');
        }
        textarea.setSelectionRange(start, end);
        // execCommand keeps the insert in the browser's undo history; setRangeText is the fallback.
        if (!document.execCommand('insertText', false, insertion)) {
            textarea.setRangeText(insertion, start, end, 'end');
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
        }
    };

    const addImages = async (files: File[]) => {
        const textarea = bodyRef.current;
        // Check room for every link before uploading, so a refused insert never leaves an unused file on the server.
        // The stored URL is at most "/api/images/<uuid>.webp" (53 characters); 2 newlines may be added per link.
        const needed = files.reduce(
            (total, file) => total + imageLinkMarkdown(file.name.replace(/\.[^.]+$/, ''), 'x'.repeat(53)).length + 2,
            0
        );
        if (
            textarea &&
            textarea.value.length - (textarea.selectionEnd - textarea.selectionStart) + needed > maxLength
        ) {
            setSectionError('Remove some text before adding an image.');
            return;
        }
        uploadController.current?.abort();
        const controller = new AbortController();
        uploadController.current = controller;
        setUploading(true);
        setSectionError('');
        try {
            for (const file of files) {
                const image = await uploadImage(file, controller.signal);
                if (controller.signal.aborted) return;
                insertImageLink(image.name.replace(/\.[^.]+$/, ''), image.url);
            }
        } catch (error) {
            if (!controller.signal.aborted)
                setSectionError(error instanceof Error ? error.message : 'The image could not be uploaded.');
        } finally {
            if (!controller.signal.aborted) setUploading(false);
        }
    };

    return (
        <div
            className={`field-group editor-body markdown-editor${compact ? ' markdown-editor-compact' : ''}`}
            data-mode={mode}
        >
            {!compact && <MarkdownSyntaxHelp label={label} labelId={labelId} />}
            <div className="markdown-editor-toolbar">
                <div className="segmented markdown-mode" role="group" aria-label={`${label} mode`}>
                    <span className="segment-fill" style={style} aria-hidden="true" />
                    <button
                        type="button"
                        className="segment-button"
                        aria-pressed={mode === 'edit'}
                        onClick={() => setMode('edit')}
                    >
                        Edit
                    </button>
                    <button
                        type="button"
                        className="segment-button"
                        aria-pressed={mode === 'preview'}
                        onClick={showPreview}
                    >
                        Preview
                    </button>
                </div>
                {mode === 'edit' && (
                    <button
                        type="button"
                        className="secondary-button markdown-add-section"
                        aria-label="Add section"
                        data-tooltip={compact ? 'Add section' : undefined}
                        onClick={insertSection}
                    >
                        <Plus size={14} aria-hidden="true" />
                        <span className="editor-action-full">Add section</span>
                    </button>
                )}
                {mode === 'edit' && (
                    <button
                        type="button"
                        className="secondary-button markdown-add-image"
                        aria-label="Add image"
                        data-tooltip={compact ? 'Add image' : undefined}
                        disabled={uploading}
                        onClick={() => imageInput.current?.click()}
                    >
                        <ImagePlus size={14} aria-hidden="true" />
                        <span className="editor-action-full">Add image</span>
                    </button>
                )}
                {compact && <MarkdownSyntaxHelp label={label} labelId={labelId} />}
            </div>
            <input
                ref={imageInput}
                type="file"
                accept={localImageAccept}
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = '';
                    if (file) void addImages([file]);
                }}
            />
            <textarea
                ref={bodyRef}
                id={`${labelId}-input`}
                aria-labelledby={labelId}
                className="field-textarea journal-textarea markdown-editor-textarea"
                name={name}
                maxLength={maxLength}
                defaultValue={defaultValue}
                hidden={mode === 'preview'}
                aria-describedby={indentHintId}
                onInput={(event) => {
                    setPreviewBody(event.currentTarget.value);
                }}
                onBlur={() => {
                    leaveOnTab.current = false;
                }}
                onDragOver={(event) => {
                    if (event.dataTransfer.types.includes('Files')) event.preventDefault();
                }}
                onDrop={(event) => {
                    if (!event.dataTransfer.types.includes('Files')) return;
                    event.preventDefault();
                    const images = localImageFiles(event.dataTransfer.files);
                    if (images.length === 0) setSectionError('Choose a PNG, JPEG, GIF or WebP image.');
                    else void addImages(images);
                }}
                onPaste={(event) => {
                    const images = localImageFiles(event.clipboardData.files);
                    if (images.length > 0) {
                        event.preventDefault();
                        void addImages(images);
                        return;
                    }
                    const pasted = event.clipboardData.getData('text/plain');
                    if (!pasted) return;
                    const textarea = event.currentTarget;
                    const { selectionStart: start, selectionEnd: end, value } = textarea;
                    const insert = linkFromPaste(value.slice(start, end), pasted) ?? cleanPastedList(pasted);
                    if (insert === null || value.length - (end - start) + insert.length > maxLength) return;
                    event.preventDefault();
                    // execCommand keeps the paste in the browser's undo history; setRangeText is the fallback.
                    if (!document.execCommand('insertText', false, insert)) {
                        textarea.setRangeText(insert, start, end, 'end');
                        textarea.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                }}
                onSelect={(event) => {
                    setIndentDepth(markdownIndentDepth(event.currentTarget.value, event.currentTarget.selectionStart));
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                        event.preventDefault();
                        // The entry editor closes on Escape (asking first if there are unsaved changes).
                        if (!compact) event.stopPropagation();
                        leaveOnTab.current = true;
                        return;
                    }
                    const leave = leaveOnTab.current;
                    leaveOnTab.current = false;
                    if (
                        event.key === 'Enter' &&
                        !event.shiftKey &&
                        !event.ctrlKey &&
                        !event.altKey &&
                        !event.metaKey &&
                        !event.nativeEvent.isComposing
                    ) {
                        const textarea = event.currentTarget;
                        const edit = continueMarkdownList(
                            textarea.value,
                            textarea.selectionStart,
                            textarea.selectionEnd
                        );
                        if (!edit || textarea.value.length - (edit.to - edit.from) + edit.insert.length > maxLength)
                            return;
                        event.preventDefault();
                        textarea.setSelectionRange(edit.from, edit.to);
                        // execCommand keeps the edit in the browser's undo history; setRangeText is the fallback.
                        const done = edit.insert
                            ? document.execCommand('insertText', false, edit.insert)
                            : edit.from === edit.to || document.execCommand('delete');
                        if (!done) {
                            textarea.setRangeText(edit.insert, edit.from, edit.to, 'end');
                            textarea.dispatchEvent(new Event('input', { bubbles: true }));
                        }
                        textarea.setSelectionRange(edit.cursor, edit.cursor);
                        return;
                    }
                    if (event.key !== 'Tab' || leave || event.ctrlKey || event.altKey || event.metaKey) return;
                    const box = event.currentTarget;
                    const lineStart =
                        box.selectionStart === 0 ? 0 : box.value.lastIndexOf('\n', box.selectionStart - 1) + 1;
                    // Shift+Tab on an unindented line has nothing to outdent, so it moves focus out of the box.
                    if (
                        event.shiftKey &&
                        box.selectionStart === box.selectionEnd &&
                        !/^[ \t]/.test(box.value.slice(lineStart))
                    )
                        return;
                    event.preventDefault();
                    const textarea = event.currentTarget;
                    const result = indentMarkdown(
                        textarea.value,
                        textarea.selectionStart,
                        textarea.selectionEnd,
                        event.shiftKey
                    );
                    if (result.value.length > maxLength) {
                        setSectionError('Remove some text before indenting.');
                        return;
                    }
                    textarea.setRangeText(result.value, 0, textarea.value.length, 'preserve');
                    textarea.setSelectionRange(result.start, result.end);
                    setPreviewBody(result.value);
                    setIndentDepth(markdownIndentDepth(result.value, result.start));
                    setSectionError('');
                    textarea.dispatchEvent(new Event('input', { bubbles: true }));
                }}
                onChange={(event) => {
                    setPreviewBody(event.currentTarget.value);
                    setIndentDepth(markdownIndentDepth(event.currentTarget.value, event.currentTarget.selectionStart));
                    setSectionError('');
                    onChange?.(event);
                }}
            />
            <div id={indentHintId} className="markdown-indent-hint" hidden={mode === 'preview'}>
                <span className="markdown-indent-arrows" role="img" aria-label={`Indentation depth: ${indentDepth}`}>
                    {Array.from({ length: indentDepth }, (_, index) => (
                        <ArrowRight key={index} size={12} aria-hidden="true" />
                    ))}
                </span>
                <span>
                    Tab indents · Shift+Tab outdents · Shift+Tab on an unindented line
                    {compact ? '' : ' or Esc then Tab'} leaves the editor
                </span>
            </div>
            {sectionError && mode === 'edit' && (
                <span className="field-hint" role="alert">
                    {sectionError}
                </span>
            )}
            {uploading && mode === 'edit' && (
                <span className="field-hint" role="status">
                    Uploading image…
                </span>
            )}
            {mode === 'preview' && (
                <MarkdownNoteBody body={previewBody} className="markdown-body markdown-editor-preview" />
            )}
        </div>
    );
}
