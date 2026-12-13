import 'katex/dist/katex.min.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from './components/ui/sonner';
import { TooltipProvider } from './components/ui/tooltip';
import { LabSessionProvider } from './lib/auth/LabSessionProvider';
import App from './App';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Could not find root element to mount to');
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <BrowserRouter>
      <TooltipProvider delayDuration={350} skipDelayDuration={300}>
        <LabSessionProvider>
          <div id="app-route" className="contents">
            <App />
          </div>
          <Toaster position="bottom-right" richColors closeButton />
        </LabSessionProvider>
      </TooltipProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
