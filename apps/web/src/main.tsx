import React from 'react';
import ReactDOM from 'react-dom/client';
import { Toaster } from 'sonner';
import { App } from './App';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    <Toaster
      theme="dark"
      position="bottom-right"
      toastOptions={{
        style: {
          background: '#16161A',
          border: '1px solid #2A2A32',
          color: '#F4F4F5',
          fontSize: '12px',
        },
      }}
    />
  </React.StrictMode>,
);
