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

@customElement('network-mac-dialog')
export class MacDialog extends LitElement {
    @property({ attribute: false }) accessor connection: any = null;
    @property({ attribute: false }) accessor dev: any = null;
    @property({ attribute: false }) accessor settings: any = null;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @consume({ context: modelContext, subscribe: true })
    accessor model: any;

    @state() accessor #mac = '';
    @state() accessor #dialogError: string | undefined = undefined;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#mac = (this.settings?.ethernet && this.settings.ethernet.assigned_mac_address) || "";
    }

    #onSubmit() {
        const idPrefix = "network-mac-settings";
        const createSettingsObj = () => ({
            ...this.settings,
            ethernet: {
                assigned_mac_address: this.#mac
            },
        });

        if (!this.#mac) {
            this.#dialogError = _("Enter a valid MAC address");
            return;
        }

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
        const idPrefix = "network-mac-settings";

        return html`
            <network-modal .dialogError=${this.#dialogError || ''}
                idPrefix=${idPrefix}
                title=${_("Ethernet MAC")}
                @submit=${() => this.#onSubmit()}>
                <pf-v6-form-group>
                    <label slot="label" for=${idPrefix + "-mac-input"}>${_("MAC")}</label>
                    <network-mac-menu idPrefix=${idPrefix}
                        .model=${this.model}
                        .mac=${this.#mac}
                        @mac-change=${(e: CustomEvent) => { this.#mac = e.detail }}>
                    </network-mac-menu>
                </pf-v6-form-group>
            </network-modal>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'network-mac-dialog': MacDialog;
    }
}
