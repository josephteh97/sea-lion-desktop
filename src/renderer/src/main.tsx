import '@xterm/xterm/css/xterm.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { App } from './components/App.tsx';
import { start } from './state.ts';

start();
createRoot(document.getElementById('root')!).render(<App />);
