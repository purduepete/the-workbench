import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { trackFocusModality } from './focusModality';
import { ThemeProvider } from './ThemeContext';
import '@fontsource-variable/fira-code';
import './styles.css';
import './first-load.css';

trackFocusModality();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
        console.warn('[offline] The service worker could not be registered.', error);
    });
}

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <ThemeProvider>
            <App />
        </ThemeProvider>
    </StrictMode>
);
