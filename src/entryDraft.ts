/**
 * A draft is offered only while the entry is still the version it was written against. Both values are server
 * timestamps, so a device clock that runs behind the server can't make a fresh draft look stale. A draft without a
 * recorded version (a new entry) is always current.
 */
export function isDraftCurrent(draftBase: string | undefined, entryUpdatedAt: string | undefined): boolean {
    return !draftBase || !entryUpdatedAt || draftBase === entryUpdatedAt;
}
