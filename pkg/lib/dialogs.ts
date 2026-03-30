/*
 * Copyright (C) 2022 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

/* DIALOG PRESENTATION PROTOCOL
 *
 * Example:
 *
 * import { dialogsContext } from "dialogs.js";
 * import { consume } from '@lit/context';
 *
 * @customElement('example-button')
 * class ExampleButton extends LitElement {
 *   @consume({ context: dialogsContext, subscribe: true })
 *   accessor dialogs!: Dialogs;
 *
 *   render() {
 *     return html`
 *       <pf-v6-button @click=${() => this.dialogs.show(html`<my-dialog></my-dialog>`)}>
 *         Open dialog
 *       </pf-v6-button>`;
 *   }
 * }
 *
 * The Dialogs provider is a LitElement that provides the dialog context
 * to all its descendants. It renders slotted children plus any active dialog.
 *
 * - Dialogs.show(template)
 *   Renders the given TemplateResult as a dialog.
 *
 * - Dialogs.close()
 *   Closes the currently shown dialog.
 *
 * - Dialogs.run(renderFn)
 *   Shows a dialog and returns a promise. The renderFn receives
 *   a DialogResult with .resolve() and .reject() methods.
 *
 * - Dialogs.isActive()
 *   Returns true if a dialog is currently shown.
 */

import { LitElement, html, type TemplateResult } from 'lit';
import { customElement } from 'lit/decorators/custom-element.js';
import { state } from 'lit/decorators/state.js';
import { createContext, provide } from '@lit/context';

export interface DialogResult<T> {
    resolve(value: T): void;
    reject(exc: unknown): void;
}

export interface Dialogs {
    show(dialog: TemplateResult): void;
    close(): void;
    run<T>(renderFn: (result: DialogResult<T>) => TemplateResult): Promise<T>;
    isActive(): boolean;
}

export const dialogsContext = createContext<Dialogs>(Symbol('dialogs'));

@customElement('cockpit-dialogs')
export class WithDialogs extends LitElement {
    @provide({ context: dialogsContext })
    @state()
    private accessor _dialogs: Dialogs = this.#createDialogsAPI();

    @state() private accessor _dialog: TemplateResult | null = null;

    #state: "close" | "show" | "run" = "close";

    #transition(expected: typeof this.#state, to: typeof this.#state, dialog: TemplateResult | null = null) {
        if (this.#state !== expected)
            throw new Error(`Dialogs.${to}() called, but that's only valid after .${expected}()`);
        this.#state = to;
        this._dialog = dialog;
    }

    #createDialogsAPI(): Dialogs {
        return {
            show: (dialog: TemplateResult) => this.#transition("close", "show", dialog),
            close: () => this.#transition("show", "close"),
            run: async <T,>(renderFn: (result: DialogResult<T>) => TemplateResult): Promise<T> => {
                try {
                    return await new Promise<T>((resolve, reject) => {
                        this.#transition("close", "run", renderFn({ resolve, reject }));
                    });
                } finally {
                    this.#transition("run", "close");
                }
            },
            isActive: () => this._dialog !== null,
        };
    }

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`<slot></slot>${this._dialog}`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-dialogs': WithDialogs;
    }
}
