import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Building2, Plus, Settings } from 'lucide-react';
import type { Company, CompanyAction, CompanyCategory, CompanyState } from '../shared/companies';
import { DialogCloseButton } from './DialogClose';
import { SelectField } from './SelectField';
import { uuid } from './uuid';

function CompanyRow({
    company,
    defaults,
    inUse,
    busy,
    run,
}: {
    company: Company;
    defaults: CompanyState['defaults'];
    inUse: boolean;
    busy: boolean;
    run: (action: CompanyAction) => Promise<boolean>;
}) {
    const [name, setName] = useState(company.name);
    const [renaming, setRenaming] = useState(false);
    const [menuPosition, setMenuPosition] = useState<CSSProperties | null>(null);
    const detailsRef = useRef<HTMLDetailsElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const closeMenu = (restoreFocus = false) => {
        if (detailsRef.current) {
            detailsRef.current.open = false;
            if (restoreFocus) detailsRef.current.querySelector('summary')?.focus();
        }
        setMenuPosition(null);
    };
    useEffect(() => {
        if (!menuPosition) return;
        const closeOnScroll = (event: Event) => {
            if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
            if (detailsRef.current) detailsRef.current.open = false;
            setMenuPosition(null);
        };
        window.addEventListener('scroll', closeOnScroll, true);
        window.addEventListener('resize', closeOnScroll);
        return () => {
            window.removeEventListener('scroll', closeOnScroll, true);
            window.removeEventListener('resize', closeOnScroll);
        };
    }, [menuPosition]);
    return (
        <li className="company-setting">
            <div className="company-setting-heading">
                <span>
                    <span>{company.name}</span>
                    {defaults.home === company.id && <span className="company-status">Personal default</span>}
                    {defaults.work === company.id && <span className="company-status">Professional default</span>}
                    {company.archived && <span className="company-status">Archived</span>}
                </span>
                <details
                    ref={detailsRef}
                    className="company-actions"
                    onToggle={(event) => {
                        if (!event.currentTarget.open) {
                            setMenuPosition(null);
                            return;
                        }
                        const trigger = event.currentTarget.querySelector('summary')?.getBoundingClientRect();
                        const dialog = event.currentTarget.closest('dialog')?.getBoundingClientRect();
                        const menu = menuRef.current?.getBoundingClientRect();
                        if (!trigger || !dialog || !menu) return;
                        const above = Math.max(0, trigger.top - Math.max(0, dialog.top) - 8);
                        const below = Math.max(0, Math.min(window.innerHeight, dialog.bottom) - trigger.bottom - 8);
                        const openAbove = below < menu.height && above > below;
                        setMenuPosition({
                            left: Math.max(
                                dialog.left + 8,
                                Math.min(trigger.right - menu.width, dialog.right - menu.width - 8)
                            ),
                            maxHeight: openAbove ? above : below,
                            ...(openAbove
                                ? { top: 'auto', bottom: window.innerHeight - trigger.top + 4 }
                                : { top: trigger.bottom + 4 }),
                            visibility: 'visible',
                        });
                    }}
                    onBlur={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget)) closeMenu();
                    }}
                    onKeyDown={(event) => {
                        if (event.key === 'Escape' && detailsRef.current?.open) {
                            event.preventDefault();
                            event.stopPropagation();
                            closeMenu(true);
                        }
                    }}
                >
                    <summary className="wb-icon-button" aria-label={`Actions for ${company.name}`}>
                        <Settings size={16} aria-hidden="true" />
                    </summary>
                    <div
                        ref={menuRef}
                        className="company-actions-panel"
                        style={menuPosition ?? undefined}
                        aria-label={`Actions for ${company.name}`}
                    >
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                                closeMenu(true);
                                setName(company.name);
                                setRenaming(true);
                            }}
                        >
                            Rename
                        </button>
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                                closeMenu(true);
                                void run({
                                    kind: 'archive',
                                    mutationId: uuid(),
                                    id: company.id,
                                    archived: !company.archived,
                                });
                            }}
                        >
                            {company.archived ? 'Restore' : 'Archive'}
                        </button>
                        {!inUse && !Object.values(defaults).includes(company.id) && (
                            <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                    closeMenu(true);
                                    if (window.confirm(`Delete ${company.name}?`))
                                        void run({ kind: 'delete', mutationId: uuid(), id: company.id });
                                }}
                            >
                                Delete
                            </button>
                        )}
                    </div>
                </details>
            </div>
            {renaming && (
                <form
                    className="company-rename"
                    onSubmit={(event) => {
                        event.preventDefault();
                        void run({
                            kind: 'rename',
                            mutationId: uuid(),
                            id: company.id,
                            expectedName: company.name,
                            name: name.trim(),
                        }).then((success) => {
                            if (success) setRenaming(false);
                        });
                    }}
                >
                    <label>
                        <span className="sr-only">Name for {company.name}</span>
                        <input
                            className="field-input"
                            value={name}
                            maxLength={128}
                            autoFocus
                            onChange={(event) => setName(event.target.value)}
                        />
                    </label>
                    <button
                        type="submit"
                        className="secondary-button"
                        disabled={busy || !name.trim() || name.trim() === company.name}
                    >
                        Save
                    </button>
                    <button type="button" className="secondary-button" onClick={() => setRenaming(false)}>
                        Cancel
                    </button>
                </form>
            )}
        </li>
    );
}

export function CompaniesDialog({
    state,
    manage,
    onClose,
}: {
    state: CompanyState | null;
    manage: (action: CompanyAction) => Promise<string | null>;
    onClose: () => void;
}) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const returnFocus = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const [name, setName] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        const previous = returnFocus.current;
        if (dialog && !dialog.open) dialog.showModal();
        dialog?.focus({ preventScroll: true });
        return () => {
            if (dialog?.open) dialog.close();
            if (previous?.isConnected) previous.focus({ preventScroll: true });
        };
    }, []);

    const run = async (action: CompanyAction) => {
        setBusy(true);
        setError(null);
        try {
            const result = await manage(action);
            setError(result);
            return result === null;
        } finally {
            setBusy(false);
        }
    };
    const active = state?.companies.filter((item) => !item.archived) ?? [];
    const options = [
        { value: '', label: 'No default' },
        ...active.map((item) => ({ value: item.id, label: item.name })),
    ];
    return (
        <dialog
            ref={dialogRef}
            className="dialog-backdrop solutions-dialog"
            aria-labelledby="companies-dialog-title"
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
                        <span>
                            <Building2 size={13} aria-hidden="true" /> Settings
                        </span>
                        <span aria-hidden="true">/</span>
                        <h2 id="companies-dialog-title">Manage companies</h2>
                    </div>
                    <div className="entry-actions">
                        <DialogCloseButton onClose={onClose} />
                    </div>
                </div>
                {state ? (
                    <>
                        <div className="company-defaults">
                            {(['home', 'work'] as CompanyCategory[]).map((category) => (
                                <div className="entry-prop" key={category}>
                                    <span className="field-label">
                                        {category === 'home' ? 'Personal default' : 'Professional default'}
                                    </span>
                                    <SelectField
                                        ariaLabel={category === 'home' ? 'Personal default' : 'Professional default'}
                                        value={state.defaults[category] ?? ''}
                                        options={options}
                                        onChange={(value) => {
                                            if (!busy)
                                                void run({
                                                    kind: 'default',
                                                    mutationId: uuid(),
                                                    category,
                                                    expectedCompanyId: state.defaults[category],
                                                    companyId: value || null,
                                                });
                                        }}
                                    />
                                </div>
                            ))}
                        </div>
                        <form
                            className="company-create"
                            onSubmit={(event) => {
                                event.preventDefault();
                                if (!name.trim()) return;
                                void run({ kind: 'create', mutationId: uuid(), id: uuid(), name: name.trim() }).then(
                                    (success) => {
                                        if (success) setName('');
                                    }
                                );
                            }}
                        >
                            <label>
                                <span className="sr-only">New company name</span>
                                <input
                                    className="field-input"
                                    value={name}
                                    maxLength={128}
                                    placeholder="New company"
                                    onChange={(event) => setName(event.target.value)}
                                />
                            </label>
                            <button type="submit" className="wb-primary-button" disabled={busy || !name.trim()}>
                                <Plus size={15} aria-hidden="true" />
                                Add company
                            </button>
                        </form>
                        <ul className="company-settings">
                            {state.companies.map((company) => (
                                <CompanyRow
                                    key={company.id}
                                    company={company}
                                    defaults={state.defaults}
                                    inUse={state.assignments.some((item) => item.companyId === company.id)}
                                    busy={busy}
                                    run={run}
                                />
                            ))}
                        </ul>
                    </>
                ) : (
                    <p className="field-hint">Company information is unavailable. Reconnect and try again.</p>
                )}
                {error && (
                    <p className="dialog-error" role="alert">
                        {error}
                    </p>
                )}
            </div>
        </dialog>
    );
}
