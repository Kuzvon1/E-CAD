import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ManualBook, ManualImages } from './content';
import { ManualApp } from './ManualApp';
import './manual.css';

const container = document.getElementById('root');
if (container === null) throw new Error('root element missing');
createRoot(container).render(
  <StrictMode>
    <ManualApp book={ManualBook} images={ManualImages} />
  </StrictMode>,
);
