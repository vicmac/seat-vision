import { render } from 'preact';
import { UI_THEME_CSS } from '../styles/theme';
import { HudApp } from './HudApp';

const SHADOW_HOST_ID = 'sb-seat-guru-shadow-host';

export function mountShadowHud(): void {
  // Only mount the floating HUD in the top-level window to avoid duplicate overlays in subframes
  if (window !== window.top) {
    return;
  }

  const mountNow = () => {
    if (!document.body) {
      return;
    }

    if (document.getElementById(SHADOW_HOST_ID)) {
      return;
    }

    const host = document.createElement('div');
    host.id = SHADOW_HOST_ID;
    host.style.all = 'initial';
    host.style.color = '#f8fafc';
    host.style.colorScheme = 'dark';
    host.style.position = 'fixed';
    host.style.zIndex = '2147483646';
    host.style.bottom = '0';
    host.style.right = '0';
    document.body.appendChild(host);

    const shadowRoot = host.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = UI_THEME_CSS;
    shadowRoot.appendChild(styleEl);

    const mountContainer = document.createElement('div');
    mountContainer.className = 'vsi-root';
    shadowRoot.appendChild(mountContainer);

    render(<HudApp />, mountContainer);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountNow, { once: true });
  } else {
    mountNow();
  }
}
