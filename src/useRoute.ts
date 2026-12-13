import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export type Route = '/notes' | '/tasks' | '/ideas' | '/archive/notes' | '/archive/tasks' | '/archive/solutions';

/** Notes is the home page: `/` and unknown paths open it. */
const readRoute = (): Route => {
    const path = window.location.pathname;
    if (path === '/archive') return '/archive/solutions';
    return path === '/tasks' ||
        path === '/ideas' ||
        path === '/archive/notes' ||
        path === '/archive/tasks' ||
        path === '/archive/solutions'
        ? path
        : '/notes';
};

/** Page links use pushState and back/forward use popstate, with a shared draft guard. */
export function useRoute(canNavigate: () => boolean = () => true): [Route, (next: Route) => void] {
    const [route, setRoute] = useState(() => {
        const initial = readRoute();
        // Show the page's own address, so `/` and old links land on `/notes`.
        if (window.location.pathname !== initial)
            window.history.replaceState(
                window.history.state,
                '',
                `${initial}${window.location.search}${window.location.hash}`
            );
        return initial;
    });
    const routeRef = useRef(route);
    const guardRef = useRef(canNavigate);

    useLayoutEffect(() => {
        routeRef.current = route;
        guardRef.current = canNavigate;
    }, [route, canNavigate]);

    useEffect(() => {
        const onPopState = () => {
            if (!guardRef.current()) {
                window.history.pushState(null, '', routeRef.current);
                return;
            }
            const next = readRoute();
            routeRef.current = next;
            setRoute(next);
        };
        window.addEventListener('popstate', onPopState);
        return () => window.removeEventListener('popstate', onPopState);
    }, []);

    const navigate = useCallback((next: Route) => {
        if (next === routeRef.current || !guardRef.current()) return;
        window.history.pushState(null, '', next);
        routeRef.current = next;
        setRoute(next);
    }, []);

    return [route, navigate];
}
