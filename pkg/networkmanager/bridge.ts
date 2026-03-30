/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import { dialogSave } from './dialogs-common.ts';
import { modelContext } from './model-context.ts';
import { dialogsContext, type Dialogs } from "dialogs.ts";

import { v4 as uuidv4 } from 'uuid';
import {
    member_connection_for_interface,
    member_interface_choices,
} from './interfaces.js';

const _ = cockpit.gettext;

@customElement('network-bridge-dialog')
export class BridgeDialog extends LitElement {
    @property({ attribute: false }) accessor connection: any = null;
    @property({ attribute: false }) accessor dev: any = null;
    @property({ attribute: false }) accessor settings: any = null;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @consume({ context: modelContext, subscribe: true })
    accessor model: any;

    @state() accessor #dialogError: string | undefined = undefined;
    @state() accessor #iface = '';
    @state() accessor #stp = false;
    @state() accessor #priority: any = 10;
    @state() accessor #forwardDelay: any = 10;
    @state() accessor #helloTime: any = 10;
    @state() accessor #maxAge: any = 10;
    @state() accessor #memberChoices: Record<string, boolean> = {};
    #memberChoicesInit: Record<string, boolean> = {};

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#iface = this.settings.connection.interface_name;
        this.#stp = !!this.settings.bridge.stp;
        this.#priority = this.settings.bridge.priority || 10;
        this.#forwardDelay = this.settings.bridge.forward_delay || 10;
        this.#helloTime = this.settings.bridge.hello_time || 10;
        this.#maxAge = this.settings.bridge.max_age || 10;

        this.#memberChoicesInit = {};
        member_interface_choices(this.model, this.connection).forEach((iface: any) => {
            this.#memberChoicesInit[iface.Name] = !!member_connection_for_interface(this.connection, iface);
        });
        this.#memberChoices = { ...this.#memberChoicesInit };
    }

    #onSubmit() {
        const createSettingsObj = () => ({
            ...this.settings,
            connection: {
                ...this.settings.connection,
                id: this.#iface,
                interface_name: this.#iface,
            },
            bridge: {
                ...this.settings.bridge,
                stp: this.#stp,
                ...(this.#stp && {
                    priority: this.#priority,
                    forward_delay: this.#forwardDelay,
                    hello_time: this.#helloTime,
                    max_age: this.#maxAge
                }),
                interface_name: this.#iface,
            }
        });

        dialogSave({
            model: this.model,
            dev: this.dev,
            connection: this.connection,
            members: this.#memberChoices,
            membersInit: this.#memberChoicesInit,
            settings: createSettingsObj(),
            setDialogError: (e: string) => { this.#dialogError = e },
            onClose: () => this.dialogs.close(),
        });
    }

    override render() {
        const idPrefix = "network-bridge-settings";

        return html`
            <network-modal .dialogError=${this.#dialogError || ''}
                idPrefix=${idPrefix}
                title=${!this.connection ? _("Add bridge") : _("Edit bridge settings")}
                ?isCreateDialog=${!this.connection}
                @submit=${() => this.#onSubmit()}>
                <network-name-input idPrefix=${idPrefix}
                    .iface=${this.#iface}
                    @name-change=${(e: CustomEvent) => { this.#iface = e.detail }}></network-name-input>
                <pf-v6-form-group>
                    <label slot="label">${_("Ports")}</label>
                    <network-member-choices idPrefix=${idPrefix}
                        .memberChoices=${this.#memberChoices}
                        .model=${this.model}
                        .group=${this.connection}
                        @members-change=${(e: CustomEvent) => { this.#memberChoices = e.detail }}>
                    </network-member-choices>
                </pf-v6-form-group>
                <pf-v6-form-group>
                    <label slot="label">${_("Options")}</label>
                    <input type="checkbox" id=${idPrefix + "-stp-enabled-input"}
                        .checked=${this.#stp}
                        @change=${(e: Event) => { this.#stp = (e.target as HTMLInputElement).checked }}>
                    <label for=${idPrefix + "-stp-enabled-input"}>${_("Spanning tree protocol (STP)")}</label>
                    ${this.#stp
                        ? html`
                            <pf-v6-form-group>
                                <label slot="label" for="network-bridge-stp-settings-priority-input">${_("STP priority")}</label>
                                <pf-v6-text-input id="network-bridge-stp-settings-priority-input"
                                    class="network-number-field"
                                    .value=${String(this.#priority)}
                                    @change=${(e: Event) => { this.#priority = (e.target as any).value }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>
                            <pf-v6-form-group>
                                <label slot="label" for="network-bridge-stp-settings-forward-delay-input">${_("STP forward delay")}</label>
                                <pf-v6-text-input id="network-bridge-stp-settings-forward-delay-input"
                                    class="network-number-field"
                                    .value=${String(this.#forwardDelay)}
                                    @change=${(e: Event) => { this.#forwardDelay = (e.target as any).value }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>
                            <pf-v6-form-group>
                                <label slot="label" for="network-bridge-stp-settings-hello-time-input">${_("STP hello time")}</label>
                                <pf-v6-text-input id="network-bridge-stp-settings-hello-time-input"
                                    class="network-number-field"
                                    .value=${String(this.#helloTime)}
                                    @change=${(e: Event) => { this.#helloTime = (e.target as any).value }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>
                            <pf-v6-form-group>
                                <label slot="label" for="network-bridge-stp-settings-max-age-input">${_("STP maximum message age")}</label>
                                <pf-v6-text-input id="network-bridge-stp-settings-max-age-input"
                                    class="network-number-field"
                                    .value=${String(this.#maxAge)}
                                    @change=${(e: Event) => { this.#maxAge = (e.target as any).value }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>`
                        : nothing}
                </pf-v6-form-group>
            </network-modal>`;
    }
}

export const getGhostSettings = ({ newIfaceName }: { newIfaceName: string }) => ({
    connection: {
        id: newIfaceName,
        autoconnect: true,
        type: "bridge",
        uuid: uuidv4(),
        interface_name: newIfaceName
    },
    bridge: {
        interface_name: newIfaceName,
        stp: false,
        priority: 32768,
        forward_delay: 15,
        hello_time: 2,
        max_age: 20,
        ageing_time: 300
    }
});

declare global {
    interface HTMLElementTagNameMap {
        'network-bridge-dialog': BridgeDialog;
    }
}
