import { Brand } from './afisha/Brand';

export function PanelHeader() {
  return (
    <header className="af af-header">
      <div className="topbar">
        <a href="/events" aria-label="ЛИГА LIVE" className="wordmark"><Brand /></a>
      </div>
    </header>
  );
}
