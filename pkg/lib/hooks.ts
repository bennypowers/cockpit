/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { EventEmitter } from 'cockpit/event';
import { type ReactiveController, type ReactiveControllerHost } from 'lit';
import { dequal } from 'dequal/lite';

/* REACTIVE CONTROLLERS
 *
 * These are Lit reactive controllers for Cockpit specific things,
 * replacing the former React hooks.
 *
 * Overview:
 *
 * - PageLocationController: For following along with cockpit.location.
 *
 * - LoggedInUserController: For accessing information about the currently
 * logged in user.
 *
 * - FileController: For reading and watching files.
 *
 * - EventController: For reacting to events emitted by arbitrary objects.
 *
 * - EmitterController: For reacting to events from our EventEmitter.
 */

/* - PageLocationController
 *
 * class MyComponent extends LitElement {
 *   #location = new PageLocationController(this);
 *
 *   render() {
 *     const { path, options } = this.#location.value;
 *     ...
 *   }
 * }
 */

export class PageLocationController implements ReactiveController {
    value = cockpit.location;

    constructor(private host: ReactiveControllerHost) {
        host.addController(this);
    }

    #update = () => {
        this.value = cockpit.location;
        this.host.requestUpdate();
    };

    hostConnected(): void {
        cockpit.addEventListener("locationchanged", this.#update);
    }

    hostDisconnected(): void {
        cockpit.removeEventListener("locationchanged", this.#update);
    }
}

/* - LoggedInUserController
 *
 * class MyComponent extends LitElement {
 *   #user = new LoggedInUserController(this);
 *
 *   render() {
 *     const name = this.#user.value?.name;
 *     ...
 *   }
 * }
 */

const cockpit_user_promise = cockpit.user();
let cockpit_user: cockpit.UserInfo | null = null;
cockpit_user_promise.then(user => { cockpit_user = user }).catch(err => console.error(err));

export class LoggedInUserController implements ReactiveController {
    value: cockpit.UserInfo | null = cockpit_user;

    constructor(private host: ReactiveControllerHost) {
        host.addController(this);
    }

    hostConnected(): void {
        if (!cockpit_user) {
            cockpit_user_promise.then(user => {
                this.value = user;
                this.host.requestUpdate();
            });
        }
    }
}

/* - FileController
 *
 * class MyComponent extends LitElement {
 *   #hostname = new FileController(this, "/etc/hostname", { superuser: "try" });
 *
 *   render() {
 *     const content = this.#hostname.content;
 *     const error = this.#hostname.error;
 *     ...
 *   }
 * }
 */

export class FileController implements ReactiveController {
    content: string | false | null = null;
    error: cockpit.BasicError | false | null = null;
    #handle: ReturnType<typeof cockpit.file> | null = null;
    #logErrors: boolean;

    constructor(
        private host: ReactiveControllerHost,
        private path: string,
        private options: cockpit.JsonObject = {},
        hookOptions: { log_errors?: boolean } = { log_errors: true },
    ) {
        this.#logErrors = hookOptions.log_errors ?? true;
        host.addController(this);
    }

    hostConnected(): void {
        this.#handle = cockpit.file(this.path, this.options);
        this.#handle.watch((data, _tag, error) => {
            this.content = data || false;
            this.error = error || false;
            if (!data && this.#logErrors)
                console.warn("Can't read " + this.path + ": " + (error ? error.toString() : "not found"));
            this.host.requestUpdate();
        });
    }

    hostDisconnected(): void {
        this.#handle?.close();
        this.#handle = null;
    }
}

/* - EventController
 *
 * Triggers a re-render when a cockpit EventSource emits an event.
 *
 * class MyComponent extends LitElement {
 *   #proxy: SomeProxy;
 *   #changed = new EventController(this, () => this.#proxy, "changed");
 *
 *   render() { ... }
 * }
 */

export class EventController<EM extends cockpit.EventMap, E extends keyof EM> implements ReactiveController {
    #cleanup: (() => void) | null = null;

    constructor(
        private host: ReactiveControllerHost,
        private getSource: () => cockpit.EventSource<EM> | null,
        private event: E,
        private handler?: cockpit.EventListener<EM[E]>,
    ) {
        host.addController(this);
    }

    hostConnected(): void {
        const obj = this.getSource();
        if (!obj) return;

        const update = (...args: Parameters<cockpit.EventListener<EM[E]>>) => {
            this.handler?.(...args);
            this.host.requestUpdate();
        };

        obj.addEventListener(this.event, update);
        this.#cleanup = () => obj.removeEventListener(this.event, update);
    }

    hostDisconnected(): void {
        this.#cleanup?.();
        this.#cleanup = null;
    }
}

/* - EmitterController
 *
 * Triggers a re-render when our EventEmitter emits an event.
 *
 * class MyComponent extends LitElement {
 *   #state = new ShellState();
 *   #stateUpdated = new EmitterController(this, () => this.#state, "update");
 *
 *   render() { ... }
 * }
 */

export class EmitterController<EM extends { [E in keyof EM]: (...args: never[]) => void }, E extends keyof EM> implements ReactiveController {
    #off: (() => void) | null = null;

    constructor(
        private host: ReactiveControllerHost,
        private getSource: () => EventEmitter<EM> | null,
        private event: E,
    ) {
        host.addController(this);
    }

    hostConnected(): void {
        const obj = this.getSource();
        if (!obj) return;

        const update = (() => {
            this.host.requestUpdate();
        }) as EM[E];

        this.#off = obj.on(this.event, update) ?? null;
    }

    hostDisconnected(): void {
        this.#off?.();
        this.#off = null;
    }
}

/* Utility: deep equal comparison, useful for reactive property comparisons */
export { dequal } from 'dequal/lite';
