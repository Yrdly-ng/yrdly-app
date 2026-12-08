const SOUND_URL = '/sounds/yrdly.wav';
const MIN_GAP_MS = 2000;
let last = 0;
let audio: HTMLAudioElement | null = null;

/** Plays the Yrdly chime for a new notification. Quiet when the tab is hidden or the browser blocks audio. */
export function playNotificationSound(now: number = Date.now()): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (document.visibilityState !== 'visible' || now - last < MIN_GAP_MS) return;
  last = now;
  try {
    audio ??= new Audio(SOUND_URL);
    audio.currentTime = 0;
    audio.volume = 0.6;
    void audio.play().catch(() => {});
  } catch { /* sound is a nicety, never an error */ }
}
