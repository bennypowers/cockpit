/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { LitElement, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import { dialogSave } from './dialogs-common.ts';
import { modelContext } from './model-context.ts';
import { dialogsContext, type Dialogs } from "dialogs.ts";

const _ = cockpit.gettext;

@customElement('network-mtu-dialog')
export class MtuDialog extends LitElement {
    @property({ attribute: false }) accessor connection: any = null;
    @property({ attribute: false }) accessor dev: any = null;
    @property({ attribute: false }) accessor settings: any = null;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @consume({ context: modelContext, subscribe: true })
    accessor model: any;

    @state() accessor #dialogError: string | undefined = undefined;
    @state() accessor #mode = 'auto';
    @state() accessor #mtu: string | number = '';

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#mode = !this.settings?.ethernet?.mtu ? "auto" : "custom";
        this.#mtu = this.settings?.ethernet?.mtu ? this.settings.ethernet.mtu : '';
    }

    #onSubmit() {
        const mtuNew = this.#mode == 'auto' ? 0 : parseInt(String(this.#mtu), 10);
        if (isNaN(mtuNew) || mtuNew < 0) {
            this.#dialogError = _("MTU must be a positive number");
            return;
        }
        const createSettingsObj = () => ({
            ...this.settings,
            ethernet: {
                ...this.settings.ethernet,
                mtu: mtuNew,
            }
        });

        dialogSave({
            model: this.model,
            dev: this.dev,
            connection: this.connection,
            settings: createSettingsObj(),
            setDialogError: (e: string) => { this.#dialogError = e },
            onClose: () => this.dialogs.close(),
        });
    }

    override render() {
        const idPrefix = "network-mtu-settings";

        return html`
            <network-modal .dialogError=${this.#dialogError || ''}
                idPrefix=${idPrefix}
                title=${_("Ethernet MTU")}
                @submit=${() => this.#onSubmit()}>
                <div>
                    <input type="radio" id=${idPrefix + "-auto"}
                        name="mtu-mode" value="auto"
                        .checked=${this.#mode == "auto"}
                        @change=${() => { this.#mode = "auto" }}>
                    <label for=${idPrefix + "-auto"}>${_("Automatic")}</label>
                </div>
                <div class="ct-align-center">
                    <input type="radio" id=${idPrefix + "-custom"}
                        name="mtu-mode" value="custom"
                        .checked=${this.#mode == "custom"}
                        @change=${() => { this.#mode = "custom" }}>
                    <label for=${idPrefix + "-custom"}>
                        <span>${_("Set to")}</span>
                        <pf-v6-text-input id=${idPrefix + "-input"}
                            .value=${String(this.#mtu)}
                            class="mtu-label-input"
                            @change=${(e: Event) => { this.#mtu = (e.target as any).value }}>
                        </pf-v6-text-input>
                    </label>
                </div>
            </network-modal>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'network-mtu-dialog': MtuDialog;
    }
}
