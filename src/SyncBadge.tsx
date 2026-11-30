import { CircleAlert, Cloud, CloudOff, CloudUpload, RefreshCw } from 'lucide-react';
import type { SyncStatus } from './useIdeasSync';

const severity: SyncStatus[] = ['synced', 'waiting', 'syncing', 'paused', 'offline'];

/** The header shows one badge for ideas and notes: the most serious status. */
export const worstStatus = (...statuses: SyncStatus[]): SyncStatus =>
    statuses.reduce((worst, status) => (severity.indexOf(status) > severity.indexOf(worst) ? status : worst));

export function SyncBadge({
    status,
    waiting,
    detail,
    onRetry,
}: {
    status: SyncStatus;
    waiting: number;
    /** The failure behind a paused or offline status, shown in the tooltip. */
    detail?: string | null;
    /** When set and sync needs attention, the badge becomes a retry button. */
    onRetry?: () => void;
}) {
    const pending = `${waiting} ${waiting === 1 ? 'change' : 'changes'} waiting`;
    const { icon: Icon, label } = {
        synced: { icon: Cloud, label: 'Synced' },
        syncing: { icon: RefreshCw, label: 'Syncing' },
        waiting: { icon: CloudUpload, label: pending },
        offline: { icon: CloudOff, label: waiting > 0 ? `Offline, ${pending}` : 'Offline' },
        paused: { icon: CircleAlert, label: waiting > 0 ? `Sync paused, ${pending}` : 'Sync paused' },
    }[status];
    const needsAttention = status === 'paused' || status === 'offline';
    const tooltip = needsAttention && detail ? `${detail} Click to retry.` : label;
    const content = (
        <>
            <Icon size={14} aria-hidden="true" />
            {/* In the header, a healthy sync is just the cloud; anything needing attention spells itself out. */}
            <span className={status === 'synced' ? 'sr-only' : undefined}>{label}</span>
        </>
    );
    if (needsAttention && onRetry)
        return (
            <button
                type="button"
                className="local-badge local-badge-button"
                data-sync-status={status}
                data-tooltip={tooltip}
                data-tooltip-pos="top"
                aria-label={`${label}. ${detail ?? ''} Retry sync`.replace(/\s+/g, ' ')}
                onClick={onRetry}
            >
                {content}
            </button>
        );
    return (
        <span
            className="local-badge"
            data-sync-status={status}
            data-tooltip={tooltip}
            data-tooltip-pos="top"
            role="status"
        >
            {content}
        </span>
    );
}
