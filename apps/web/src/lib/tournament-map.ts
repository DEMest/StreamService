import { tileLayer, type Map as LeafletMap } from 'leaflet';

export function addTournamentTiles(instance: LeafletMap, onErrorChange: (failed: boolean) => void) {
  // Оставляем видимым источник данных без стандартного префикса библиотеки.
  instance.attributionControl.setPrefix(false);
  tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).on('tileerror', () => onErrorChange(true)).on('tileload', () => onErrorChange(false)).addTo(instance);
}
