const RECOVERY_STORAGE_KEY = 'yrdly.chunk-recovery-at';
const RECOVERY_COOLDOWN_MS = 60_000;

type RecoveryWindow = Pick<
  Window,
  'addEventListener' | 'removeEventListener' | 'location' | 'navigator' | 'sessionStorage'
>;

function errorMessage(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (value && typeof value === 'object' && 'message' in value) {
    const message = (value as { message?: unknown }).message;
    return typeof message === 'string' ? message : '';
  }
  return '';
}

export function isChunkLoadError(value: unknown): boolean {
  const message = errorMessage(value);
  return /chunkloaderror|(?:loading|fetching)\s+(?:css\s+)?chunk\b.{0,120}(?:failed|error|unavailable)|failed to (?:load|fetch) (?:javascript )?chunk|failed to fetch dynamically imported module|importing a module script failed|application chunk unavailable/i.test(message);
}

export function installChunkLoadRecovery(
  target: RecoveryWindow,
  onRecoveryRequested?: () => void,
): () => void {
  let recoveryInProgress = false;
  let waitingForOnline = false;
  let memoryLastAttemptAt = 0;

  const canRecover = (): boolean => {
    const now = Date.now();
    try {
      const storage = target.sessionStorage;
      const previous = Number(storage.getItem(RECOVERY_STORAGE_KEY) || 0);
      if (previous > 0 && now - previous < RECOVERY_COOLDOWN_MS) return false;
      storage.setItem(RECOVERY_STORAGE_KEY, String(now));
      return true;
    } catch {
      if (memoryLastAttemptAt > 0 && now - memoryLastAttemptAt < RECOVERY_COOLDOWN_MS) return false;
      memoryLastAttemptAt = now;
      return true;
    }
  };

  const reload = (): void => {
    try {
      target.location.reload();
    } catch {
      // Recovery must never create a second application error.
    }
  };

  const requestRecovery = (): void => {
    if (recoveryInProgress) return;
    if (target.navigator.onLine === false) {
      waitingForOnline = true;
      return;
    }
    if (!canRecover()) return;

    recoveryInProgress = true;
    try {
      onRecoveryRequested?.();
    } catch {
      // Telemetry is optional; the recovery path must still run.
    }

    const serviceWorker = target.navigator.serviceWorker;
    if (!serviceWorker) {
      reload();
      return;
    }

    void serviceWorker.getRegistrations()
      .then((registrations) => Promise.allSettled(registrations.map((registration) => registration.update())))
      .catch(() => undefined)
      .finally(reload);
  };

  const onError = (event: Event): void => {
    const errorEvent = event as ErrorEvent;
    if (isChunkLoadError(errorEvent.error ?? errorEvent.message)) requestRecovery();
  };

  const onUnhandledRejection = (event: Event): void => {
    const rejectionEvent = event as PromiseRejectionEvent;
    if (isChunkLoadError(rejectionEvent.reason)) requestRecovery();
  };

  const onOnline = (): void => {
    if (!waitingForOnline) return;
    waitingForOnline = false;
    requestRecovery();
  };

  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onUnhandledRejection);
  target.addEventListener('online', onOnline);

  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onUnhandledRejection);
    target.removeEventListener('online', onOnline);
  };
}
