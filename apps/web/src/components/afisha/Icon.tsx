const shapes = {
  swap: <path d="M3 8h18l-5-5m5 13H3l5 5" />,
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="7.5" />
      <path strokeWidth="3.3" d="m16 16 5 5" />
    </>
  ),
  arrow: (
    <>
      <path d="M5 19 19 5M7 5h12v12" />
    </>
  ),
  next: (
    <>
      <path d="m8 5 7 7-7 7" />
    </>
  ),
  back: (
    <>
      <path d="m16 4-8 8 8 8" />
    </>
  ),
  left: (
    <>
      <path d="M21 12H3m8-8-8 8 8 8" />
    </>
  ),
  right: (
    <>
      <path d="M3 12h18m-8-8 8 8-8 8" />
    </>
  ),
  mouse: (
    <>
      <rect x="5" y="2" width="14" height="20" rx="7" />
      <path d="M12 6v4" />
    </>
  ),
  down: (
    <>
      <path d="m6 9 6 6 6-6" />
    </>
  ),
  close: (
    <>
      <path d="m5 5 14 14m0-14L5 19" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="4" width="18" height="17" rx="2.5" />
      <path d="M3 8h18M8 3v2m8-2v2" />
      <path d="M7.5 12h.2m4.2 0h.2m4.2 0h.2M7.5 16h.2m4.2 0h.2m4.2 0h.2" strokeWidth="2.4" />
    </>
  ),
  home: (
    <>
      <path d="M1 11 12 2l11 9m-4-7h1v3" />
      <path fill="currentColor" stroke="none" d="M3.3 12.2 12 5l8.7 7.2V20q0 2-2 2H15v-7H9v7H5.3q-2 0-2-2Z" />
    </>
  ),
  play: (
    <>
      <path
        fill="currentColor"
        stroke="none"
        d="M5 4c0-1.6 1.3-2.2 2.5-1.5l13 8c1.3.8 1.3 2.2 0 3l-13 8C6.3 22.2 5 21.6 5 20Z"
      />
    </>
  ),
  archive: (
    <>
      <path d="M5 17H4q-2 0-2-2V4q0-2 2-2h13q2 0 2 2" />
      <rect x="6" y="6.5" width="16.5" height="15" rx="2.5" />
      <path d="m12 11 5 3-5 3Z" fill="currentColor" />
    </>
  ),
  grid: (
    <>
      <g fill="currentColor" stroke="none">
        <rect x="2" y="2" width="9" height="9" rx="2" />
        <rect x="13" y="2" width="9" height="9" rx="2" />
        <rect x="2" y="13" width="9" height="9" rx="2" />
        <rect x="13" y="13" width="9" height="9" rx="2" />
      </g>
    </>
  ),
  hold: (
    <>
      <g strokeWidth="1.6">
        <path d="M9 13V5a1.6 1.6 0 0 1 3.2 0v5-2a1.5 1.5 0 0 1 3 0v2-1a1.5 1.5 0 0 1 3 0v2a1.55 1.55 0 0 1 3.1 0v4c0 3.7-2 7-6.5 7h-1c-2.7 0-4-1.4-5.3-3L4 13a1.7 1.7 0 0 1 2.6-2Z" />
        <path d="M5.5 8A5.2 5.2 0 0 1 15 4" />
      </g>
    </>
  ),
  bookmark: (
    <>
      <path d="M5.5 21V5c0-1.7.7-2.5 2.5-2.5h8c1.8 0 2.5.8 2.5 2.5v16L12 16Z" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="8" r="4" />
      <path d="M1 21a8 7 0 0 1 16 0M16 5a4 4 0 0 1 0 7m2 3a6 6 0 0 1 5 6" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="9" r="3.4" />
      <path d="M5 19a8 6 0 0 1 14 0" />
    </>
  ),
  replay: (
    <>
      <path d="M3 4v6h6M3 10a9 9 0 1 1 2 9" />
    </>
  ),
  check: (
    <>
      <path strokeWidth="3" d="m3 13 6 6L21 6" />
    </>
  ),
  art: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <circle cx="9" cy="9" r="2" />
      <path d="m3 18 5-4 3 2 6-7 4 5" />
    </>
  ),
  download: (
    <>
      <path d="M12 2v13m-5-5 5 5 5-5M4 16v4q0 1 1 1h14q1 0 1-1v-4" />
    </>
  ),
  edit: (
    <>
      <path d="m3 21 5-1L21 7 17 3 4 16Z M14 6l4 4" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9.5" />
      <path d="M12 11v5m0-9v.4" />
    </>
  ),
  share: (
    <>
      <path d="M12 15V2m-5 5 5-5 5 5M7 10H4v11h16V10h-3" />
    </>
  ),
};
export type SymbolName = keyof typeof shapes;
export function Icon({ name, size = 21 }: { name: SymbolName; size?: number }) {
  return (
    <svg
      className={`icon ic-${name}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.15"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {shapes[name]}
    </svg>
  );
}
