/**
 * The line icons of the navigation and the dashboard, drawn on a 24 px grid.
 * They are decoration beside a text label, so they are hidden from screen readers.
 */
const PATHS = {
  dashboard: 'M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-3H4zM14 7h6V4h-6z',
  hot: 'M12 3c1 3-2 4.5-2 7.5a2 2 0 0 0 4 0c0-.8-.3-1.5-.3-1.5 2 1.3 3.3 3.4 3.3 5.8A5 5 0 0 1 7 14.8C7 10.5 11 8 12 3z',
  final: 'M4 7h16v10H4zM8 7v3M12 7v5M16 7v3',
  alerts: 'M12 4 3 19h18zM12 10v4M12 16.5v.01',
  plans: 'M5 5h14v15H5zM5 10h14M9 3v4M15 3v4M9 14h2M13 14h2',
  register: 'M7 3h8l4 4v14H7zM15 3v4h4M10 12h6M10 16h6',
  trace: 'M6 5a2 2 0 1 0 0 .01M18 19a2 2 0 1 0 0 .01M6 7v4a3 3 0 0 0 3 3h6a3 3 0 0 1 3 3',
  sections: 'M6 4h12v3h-4.5v10H18v3H6v-3h4.5V7H6z',
  grades: 'M12 3l7 4v10l-7 4-7-4V7zM12 12l7-4M12 12v9M12 12 5 8',
  defects: 'M12 12m-8 0a8 8 0 1 0 16 0a8 8 0 1 0-16 0M9 9l6 6M15 9l-6 6',
  limits: 'M4 8h16M4 16h16M8 5v6M16 13v6',
  lists: 'M8 6h12M8 12h12M8 18h12M4 6v.01M4 12v.01M4 18v.01',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 4.5a3.5 3.5 0 0 1 0 6.5M17.5 14.8c2.1.6 3.5 2.4 3.5 5.2',
  audit: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6zM9 12l2.2 2.2L15 10.5',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  access: 'M8 11V8a4 4 0 0 1 8 0v3M6 11h12v9H6zM12 15v2',
  menu: 'M4 7h16M4 12h16M4 17h16',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  pieces: 'M4 8l8-4 8 4-8 4zM4 8v8l8 4 8-4V8M12 12v8',
  rate: 'M5 19 19 5M7.5 9a1.5 1.5 0 1 0 0-.01M16.5 18a1.5 1.5 0 1 0 0-.01',
  review: 'M4 12s3-6 8-6 8 6 8 6-3 6-8 6-8-6-8-6M12 12m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0',
  arrow: 'M5 12h14M13 6l6 6-6 6',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  );
}

/** The mark beside the system name: the cross-section of a rolled beam. */
export function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" focusable="false">
        <path d="M5 4h14v3.2h-5v9.6h5V20H5v-3.2h5V7.2H5z" />
      </svg>
    </span>
  );
}
