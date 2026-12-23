/**
 * A single destination in the bottom tab bar.
 */
export interface TabBarItem {
  /** Route path the tab navigates to. */
  to: string;
  /** i18n key for the tab label. */
  labelKey: string;
  /** SVG path data(s) for the outline icon. */
  iconPaths: string[];
  /** Extra route prefixes that should mark this tab as active. */
  activePrefixes?: string[];
  /** Number shown on the icon; hidden when zero. */
  badgeCount?: number;
}
