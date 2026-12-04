/**
 * Feature flags & runtime configuration for the simplified Core MVP release.
 * Future phases (ACO seating, ML dwell prediction, multi-station KDS) remain
 * preserved in types/helpers behind flags so the active UI stays focused.
 */
export const FEATURES: {
  readonly enableAcoSeating: boolean;
  readonly enableMultiStationKds: boolean;
} = {
  /** Phase 8: ACO + ML dwell-time seating recommendations & seat-count UI */
  enableAcoSeating: false,
  /** Phase 5: Multi-station KDS capacity strips & cross-table batching cues */
  enableMultiStationKds: false,
};

/** Default Owner / Admin PIN for unlocking floor & table setup (override via VITE_ADMIN_PIN) */
export const ADMIN_PIN: string =
  (import.meta.env.VITE_ADMIN_PIN as string | undefined)?.trim() || '1234';
