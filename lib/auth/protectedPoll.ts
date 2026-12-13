import { retryAfter, timerDelay, type LabSession, type LabSessionSnapshot, type PollKey } from './labSession';

interface PollOptions<T> {
  key: PollKey;
  url: string;
  cadence: number;
  visibleOnly?: boolean;
  refreshOnForeground?: boolean;
  decode: (value: unknown) => T | undefined;
  publish: (value: T) => void;
}

type RequestSlot = {
  controller: AbortController;
  generation: number;
  epoch: number;
};

/** Owns transport and cadence for one protected GET, including pending refresh demand. */
export class ProtectedPoll<T> {
  private unsubscribe?: () => void;
  private request?: RequestSlot;
  private timer?: ReturnType<typeof setTimeout>;
  private wanted = true;
  private due = 0;
  private backoff = 0;
  private failures = 0;
  private previous: LabSessionSnapshot;

  constructor(private session: LabSession, private options: PollOptions<T>) {
    this.previous = session.getSnapshot();
  }

  start() {
    if (this.unsubscribe) return;
    this.unsubscribe = this.session.subscribe(this.sync);
    this.sync();
  }

  stop() {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.clearTimer();
    this.abort();
  }

  reset() {
    this.abort();
    this.wanted = true;
    this.due = this.backoff = this.failures = 0;
    this.schedule();
  }

  refresh() {
    this.wanted = true;
    this.schedule();
  }

  private clearTimer() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private abort() {
    if (!this.request) return;
    const request = this.request;
    this.request = undefined;
    this.wanted = true;
    request.controller.abort();
  }

  private sync = () => {
    const current = this.session.getSnapshot();
    const { key, visibleOnly, refreshOnForeground } = this.options;
    const lost = key === 'runs' ? !current.grants.size : !current.grants.has(key);
    if (current.scope !== this.previous.scope || lost) {
      this.wanted = true;
      this.due = this.backoff = this.failures = 0;
    }
    if (
      (refreshOnForeground && current.foreground !== this.previous.foreground) ||
      (key === 'runs' && current.generation !== this.previous.generation) ||
      (current.rejections.get(key) === 'recovering' && this.previous.rejections.get(key) !== 'recovering')
    ) {
      this.wanted = true;
    }
    this.previous = current;
    if (this.request && ((visibleOnly && !current.visible) || !this.session.acceptsDenial(this.request.generation, this.request.epoch))) {
      this.abort();
    }
    this.schedule();
  };

  private schedule() {
    this.clearTimer();
    if (!this.unsubscribe || this.request || !this.session.admits(this.options.key) || (this.options.visibleOnly && !this.session.getSnapshot().visible)) {
      return;
    }
    const next = Math.max(this.backoff, this.wanted ? 0 : this.due);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (Date.now() < next) this.schedule();
      else void this.read();
    }, timerDelay(next));
  }

  private async read() {
    const { key, url, cadence, visibleOnly, decode, publish } = this.options;
    const { generation, epoch, visible } = this.session.getSnapshot();
    if (!this.unsubscribe || this.request || !this.session.admits(key) || (visibleOnly && !visible)) return;
    const request = { controller: new AbortController(), generation, epoch };
    const signal = request.controller.signal;
    this.request = request;
    this.wanted = false;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const stopped = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      deadline = setTimeout(() => request.controller.abort(), 10_000);
    });
    const isCurrent = () => this.request === request && this.session.admits(key) && this.session.getSnapshot().epoch === epoch;
    let delay = 0;
    let failed = true;
    try {
      const result = await Promise.race([
        stopped,
        (async () => {
          const response = await fetch(url, { signal, credentials: 'include', cache: 'no-store' });
          return response.status === 200 ? { response, value: decode(await response.json()) } : { response };
        })(),
      ]);
      if (this.request !== request) return;
      const status = result.response.status;
      if (status >= 400 && status < 500 && status !== 429) {
        failed = false;
        this.session.reject(key, status, generation, epoch);
        return;
      }
      if (!isCurrent()) {
        this.wanted = true;
        return;
      }
      if (result.value !== undefined) {
        publish(result.value);
        failed = false;
        this.backoff = this.failures = 0;
        this.due = Date.now() + cadence;
        this.session.accept(key);
        return;
      }
      if (status === 429) delay = retryAfter(result.response.headers.get('Retry-After'));
    } catch {
      if (this.request === request && !isCurrent()) this.wanted = true;
    } finally {
      clearTimeout(deadline);
      if (this.request === request) {
        if (failed && isCurrent()) {
          const interval = Math.min(120_000, cadence * 2 ** Math.min(this.failures++, 3));
          this.backoff = this.due = Date.now() + Math.max(delay, interval);
        }
        this.request = undefined;
        this.schedule();
      }
    }
  }
}
