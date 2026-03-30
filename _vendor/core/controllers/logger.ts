import { isServer, type ReactiveController, type ReactiveControllerHost } from 'lit';

export class Logger implements ReactiveController {
  private static logDebug: boolean;

  private static instances = new WeakMap<ReactiveControllerHost, Logger>();

  private get prefix() {
    if (!isServer && this.host instanceof HTMLElement) {
      return `[${this.host.localName}${this.host.id ? `#${this.host.id}` : ''}]`;
    } else {
      return `[${this.host.constructor.name}]`;
    }
  }

  static debugLog(preference = null): boolean {
    try {
      if (preference !== null) {
        Logger.logDebug = !!preference;
        localStorage.pfeLog = !!preference;
      }
      return localStorage.pfeLog === 'true';
    } catch {
      return Logger.logDebug;
    }
  }

  /* eslint-disable no-console */

  static debug(...msgs: unknown[]): void {
    if (Logger.debugLog()) {
      console.debug(...msgs);
    }
  }

  static info(...msgs: unknown[]): void {
    if (Logger.debugLog()) {
      console.info(...msgs);
    }
  }

  static log(...msgs: unknown[]): void {
    if (Logger.debugLog()) {
      console.log(...msgs);
    }
  }

  static warn(...msgs: unknown[]): void {
    console.warn(...msgs);
  }

  static error(...msgs: unknown[]): void {
    console.error([...msgs].join(' '));
  }

  /* eslint-enable no-console */

  debug(...msgs: unknown[]): void {
    Logger.debug(this.prefix, ...msgs);
  }

  info(...msgs: unknown[]): void {
    Logger.info(this.prefix, ...msgs);
  }

  log(...msgs: unknown[]): void {
    Logger.log(this.prefix, ...msgs);
  }

  warn(...msgs: unknown[]): void {
    Logger.warn(this.prefix, ...msgs);
  }

  error(...msgs: unknown[]): void {
    Logger.error(this.prefix, ...msgs);
  }

  constructor(private host: ReactiveControllerHost) {
    if (Logger.instances.get(host)) {
      return Logger.instances.get(host) as Logger;
    }
    host.addController(this);
    Logger.instances.set(host, this);
  }

  hostConnected(): void {
    this.debug('connected');
  }
}
