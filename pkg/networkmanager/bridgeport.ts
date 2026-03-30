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

@customElement('network-bridgeport-dialog')
export class BridgePortDialog extends LitElement {
    @property({ attribute: false }) accessor connection: any = null;
    @property({ attribute: false }) accessor dev: any = null;
    @property({ attribute: false }) accessor settings: any = null;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @consume({ context: modelContext, subscribe: true })
    accessor model: any;

    @state() accessor #priority: any = '';
    @state() accessor #hairPin = false;
    @state() accessor #pathCost: any = '';
    @state() accessor #dialogError: string | undefined = undefined;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        const config = this.settings?.bridge_port || {};
        this.#priority = config.priority;
        this.#hairPin = config.hairpin_mode;
        this.#pathCost = config.path_cost;
    }

    #onSubmit() {
        const createSettingsObj = () => ({
            ...this.settings,
            bridge_port: {
                ...this.settings.bridge_port,
                priority: parseInt(this.#priority, 10),
                path_cost: parseInt(this.#pathCost, 10),
                hairpin_mode: this.#hairPin,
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
        const idPrefix = "network-bridge-port-settings";

        return html`
            <network-modal .dialogError=${this.#dialogError || ''}
                idPrefix=${idPrefix}
                title=${_("Bridge port settings")}
                @submit=${() => this.#onSubmit()}>
                <pf-v6-form-group>
                    <label slot="label" for=${idPrefix + "-prio-input"}>${_("Priority")}</label>
                    <pf-v6-text-input id=${idPrefix + "-prio-input"}
                        .value=${String(this.#priority ?? '')}
                        @change=${(e: Event) => { this.#priority = (e.target as any).value }}>
                    </pf-v6-text-input>
                </pf-v6-form-group>
                <pf-v6-form-group>
                    <label slot="label" for=${idPrefix + "-path-cost-input"}>${_("Path cost")}</label>
                    <pf-v6-text-input id=${idPrefix + "-path-cost-input"}
                        .value=${String(this.#pathCost ?? '')}
                        @change=${(e: Event) => { this.#pathCost = (e.target as any).value }}>
                    </pf-v6-text-input>
                </pf-v6-form-group>
                <pf-v6-form-group>
                    <input type="checkbox" id=${idPrefix + "-hairPin-mode-input"}
                        .checked=${this.#hairPin}
                        @change=${(e: Event) => { this.#hairPin = (e.target as HTMLInputElement).checked }}>
                    <label for=${idPrefix + "-hairPin-mode-input"}>${_("Hair pin mode")}</label>
                </pf-v6-form-group>
            </network-modal>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'network-bridgeport-dialog': BridgePortDialog;
    }
}
