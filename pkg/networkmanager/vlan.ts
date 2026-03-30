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

import { v4 as uuidv4 } from 'uuid';
import {
    is_interface_connection,
    is_interesting_interface,
} from './interfaces.js';

const _ = cockpit.gettext;

@customElement('network-vlan-dialog')
export class VlanDialog extends LitElement {
    @property({ attribute: false }) accessor connection: any = null;
    @property({ attribute: false }) accessor dev: any = null;
    @property({ attribute: false }) accessor settings: any = null;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @consume({ context: modelContext, subscribe: true })
    accessor model: any;

    @state() accessor #dialogError: string | undefined = undefined;
    @state() accessor #parent = '';
    @state() accessor #vlanId: string | number = 1;
    @state() accessor #iface = '';
    #parentChoices: string[] = [];

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#parentChoices = [];
        this.model.list_interfaces().forEach((iface: any) => {
            if (!is_interface_connection(iface, this.connection) &&
                is_interesting_interface(iface))
                this.#parentChoices.push(iface.Name);
        });

        this.#parent = this.settings.vlan.parent || this.#parentChoices[0];
        this.#vlanId = this.settings.vlan.id || 1;
        this.#iface = this.settings.vlan.interface_name || (this.#parent + "." + this.#vlanId);
    }

    #onSubmit() {
        const createSettingsObj = () => ({
            ...this.settings,
            connection: {
                ...this.settings.connection,
                id: this.#iface,
                interface_name: this.#iface,
            },
            vlan: {
                ...this.settings.vlan,
                parent: this.#parent,
                id: parseInt(String(this.#vlanId), 10),
                interface_name: this.#iface,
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
        const idPrefix = "network-vlan-settings";

        return html`
            <network-modal .dialogError=${this.#dialogError || ''}
                idPrefix=${idPrefix}
                title=${!this.connection ? _("Add VLAN") : _("Edit VLAN settings")}
                ?isCreateDialog=${!this.connection}
                @submit=${() => this.#onSubmit()}>
                <pf-v6-form-group>
                    <label slot="label" for=${idPrefix + "-parent-select"}>${_("Parent")}</label>
                    <select id=${idPrefix + "-parent-select"}
                        class="pf-v6-c-form-control"
                        @change=${(e: Event) => {
                            const value = (e.target as HTMLSelectElement).value;
                            if (this.#iface == (this.#parent + "." + this.#vlanId))
                                this.#iface = value + "." + this.#vlanId;
                            this.#parent = value;
                        }}>
                        ${this.#parentChoices.map(choice => html`
                            <option value=${choice} ?selected=${choice === this.#parent}>${choice}</option>
                        `)}
                    </select>
                </pf-v6-form-group>
                <pf-v6-form-group>
                    <label slot="label" for=${idPrefix + "-vlan-id-input"}>${_("VLAN ID")}</label>
                    <pf-v6-text-input id=${idPrefix + "-vlan-id-input"}
                        .value=${String(this.#vlanId)}
                        @change=${(e: Event) => {
                            const value = (e.target as any).value;
                            if (this.#iface == (this.#parent + "." + this.#vlanId))
                                this.#iface = this.#parent + "." + value;
                            this.#vlanId = value;
                        }}>
                    </pf-v6-text-input>
                </pf-v6-form-group>
                <network-name-input idPrefix=${idPrefix}
                    .iface=${this.#iface}
                    @name-change=${(e: CustomEvent) => { this.#iface = e.detail }}></network-name-input>
            </network-modal>`;
    }
}

export const getGhostSettings = () => ({
    connection: {
        id: "",
        autoconnect: true,
        type: "vlan",
        uuid: uuidv4(),
        interface_name: ""
    },
    vlan: {
        interface_name: "",
        parent: ""
    }
});

declare global {
    interface HTMLElementTagNameMap {
        'network-vlan-dialog': VlanDialog;
    }
}
