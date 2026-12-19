import { render } from 'preact';
import { UI_THEME_CSS } from '../styles/theme';
import { SidePanelApp } from './SidePanelApp';

function mountSidePanel(): void {
  const styleEl = document.createElement('style');
  styleEl.id = 'vsi-sidepanel-theme';
  styleEl.textContent = UI_THEME_CSS;
  document.head.appendChild(styleEl);

  const rootEl = document.getElementById('app');
  if (rootEl) {
    render(<SidePanelApp />, rootEl);
  }
}

mountSidePanel();
