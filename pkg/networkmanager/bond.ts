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

export const bond_mode_choices = [
    { choice: 'balance-rr', title: _("Round robin") },
    { choice: 'active-backup', title: _("Active backup") },
    { choice: 'balance-xor', title: _("XOR") },
    { choice: 'broadcast', title: _("Broadcast") },
    { choice: '802.3ad', title: _("802.3ad") },
    { choice: 'balance-tlb', title: _("Adaptive transmit load balancing") },
    { choice: 'balance-alb', title: _("Adaptive load balancing") }
];

const bond_monitoring_choices = [
    { choice: 'mii', title: _("MII (recommended)") },
    { choice: 'arp', title: _("ARP") }
];

const modes_with_primary = [
    'active-backup',
    'balance-tlb',
    'balance-alb'
];

@customElement('network-bond-dialog')
export class BondDialog extends LitElement {
    @property({ attribute: false }) accessor connection: any = null;
    @property({ attribute: false }) accessor dev: any = null;
    @property({ attribute: false }) accessor settings: any = null;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @consume({ context: modelContext, subscribe: true })
    accessor model: any;

    @state() accessor #dialogError: string | undefined = undefined;
    @state() accessor #iface = '';
    @state() accessor #linkDownDelay = '0';
    @state() accessor #linkMonitoring = 'mii';
    @state() accessor #linkMonitoringInterval = '100';
    @state() accessor #linkUpDelay = '0';
    @state() accessor #mac = '';
    @state() accessor #memberChoices: Record<string, boolean> = {};
    @state() accessor #mode = 'active-backup';
    @state() accessor #monitoringTargets = '';
    @state() accessor #primary = '';
    #memberChoicesInit: Record<string, boolean> = {};

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        const options = this.settings.bond.options;
        this.#iface = this.settings.connection.interface_name;
        this.#linkDownDelay = options.downdelay || "0";
        this.#linkMonitoring = options.arp_interval ? "arp" : "mii";
        this.#linkMonitoringInterval = options.miimon || options.arp_interval || "100";
        this.#linkUpDelay = options.updelay || "0";
        this.#mac = (this.settings.ethernet && this.settings.ethernet.assigned_mac_address) || "";
        this.#mode = options.mode;
        this.#monitoringTargets = options.arp_ip_target;
        this.#primary = options.primary;

        this.#memberChoicesInit = {};
        member_interface_choices(this.model, this.connection).forEach((iface: any) => {
            this.#memberChoicesInit[iface.Name] = !!member_connection_for_interface(this.connection, iface);
        });
        this.#memberChoices = { ...this.#memberChoicesInit };
    }

    #onSubmit() {
        const options = { ...this.settings.bond.options };
        delete options.primary;

        const createSettingsObj = () => ({
            ...this.settings,
            connection: {
                ...this.settings.connection,
                id: this.#iface,
                interface_name: this.#iface,
            },
            ethernet: {
                assigned_mac_address: this.#mac
            },
            bond: {
                ...this.settings.bond,
                interface_name: this.#iface,
                options: {
                    ...options,
                    mode: this.#mode,
                    ...(this.#linkMonitoring == 'mii' && {
                        miimon: this.#linkMonitoringInterval,
                        updelay: this.#linkUpDelay,
                        downdelay: this.#linkDownDelay,
                    }),
                    ...(this.#linkMonitoring === 'arp' && {
                        arp_interval: this.#linkMonitoringInterval,
                        arp_ip_target: this.#monitoringTargets,
                    }),
                    ...(modes_with_primary.includes(this.#mode) && this.#primary && { primary: this.#primary })
                }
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
        const idPrefix = "network-bond-settings";

        return html`
            <network-modal .dialogError=${this.#dialogError || ''}
                idPrefix=${idPrefix}
                title=${!this.connection ? _("Add bond") : _("Edit bond settings")}
                ?isCreateDialog=${!this.connection}
                @submit=${() => this.#onSubmit()}>
                <network-name-input idPrefix=${idPrefix}
                    .iface=${this.#iface}
                    @name-change=${(e: CustomEvent) => { this.#iface = e.detail }}></network-name-input>
                <pf-v6-form-group>
                    <label slot="label">${_("Interfaces")}</label>
                    <network-member-choices idPrefix=${idPrefix}
                        .memberChoices=${this.#memberChoices}
                        .model=${this.model}
                        .group=${this.connection}
                        @members-change=${(e: CustomEvent) => { this.#memberChoices = e.detail }}>
                    </network-member-choices>
                </pf-v6-form-group>
                <pf-v6-form-group>
                    <label slot="label" for=${idPrefix + "-mac-input"}>${_("MAC")}</label>
                    <network-mac-menu idPrefix=${idPrefix}
                        .model=${this.model}
                        .mac=${this.#mac}
                        @mac-change=${(e: CustomEvent) => { this.#mac = e.detail }}>
                    </network-mac-menu>
                </pf-v6-form-group>
                <pf-v6-form-group>
                    <label slot="label" for=${idPrefix + "-mode-select"}>${_("Mode")}</label>
                    <select id=${idPrefix + "-mode-select"}
                        class="pf-v6-c-form-control"
                        @change=${(e: Event) => { this.#mode = (e.target as HTMLSelectElement).value }}>
                        ${bond_mode_choices.map(choice => html`
                            <option value=${choice.choice} ?selected=${choice.choice === this.#mode}>${choice.title}</option>
                        `)}
                    </select>
                </pf-v6-form-group>
                ${modes_with_primary.includes(this.#mode)
                    ? html`
                        <pf-v6-form-group>
                            <label slot="label" for=${idPrefix + "-primary-select"}>${_("Primary")}</label>
                            <select id=${idPrefix + "-primary-select"}
                                class="pf-v6-c-form-control"
                                @change=${(e: Event) => { this.#primary = (e.target as HTMLSelectElement).value }}>
                                <option value="" ?selected=${!this.#primary}>-</option>
                                ${Object.keys(this.#memberChoices)
                                    .filter(iface => this.#memberChoices[iface])
                                    .map(iface => html`
                                        <option value=${iface} ?selected=${iface === this.#primary}>${iface}</option>
                                    `)}
                            </select>
                        </pf-v6-form-group>`
                    : nothing}
                <pf-v6-form-group>
                    <label slot="label" for=${idPrefix + "-link-monitoring-select"}>${_("Link monitoring")}</label>
                    <select id=${idPrefix + "-link-monitoring-select"}
                        class="pf-v6-c-form-control"
                        @change=${(e: Event) => { this.#linkMonitoring = (e.target as HTMLSelectElement).value }}>
                        ${bond_monitoring_choices.map(choice => html`
                            <option value=${choice.choice} ?selected=${choice.choice === this.#linkMonitoring}>${choice.title}</option>
                        `)}
                    </select>
                </pf-v6-form-group>
                <pf-v6-form-group>
                    <label slot="label" for=${idPrefix + "-link-monitoring-interval-input"}>${_("Monitoring interval")}</label>
                    <pf-v6-text-input id=${idPrefix + "-link-monitoring-interval-input"}
                        class="network-number-field"
                        .value=${this.#linkMonitoringInterval}
                        @change=${(e: Event) => { this.#linkMonitoringInterval = (e.target as any).value }}>
                    </pf-v6-text-input>
                </pf-v6-form-group>
                ${this.#linkMonitoring == 'mii'
                    ? html`
                        <pf-v6-form-group>
                            <label slot="label" for=${idPrefix + "-link-up-delay-input"}>${_("Link up delay")}</label>
                            <pf-v6-text-input id=${idPrefix + "-link-up-delay-input"}
                                class="network-number-field"
                                .value=${this.#linkUpDelay}
                                @change=${(e: Event) => { this.#linkUpDelay = (e.target as any).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>
                        <pf-v6-form-group>
                            <label slot="label" for=${idPrefix + "-link-down-delay-input"}>${_("Link down delay")}</label>
                            <pf-v6-text-input id=${idPrefix + "-link-down-delay-input"}
                                class="network-number-field"
                                .value=${this.#linkDownDelay}
                                @change=${(e: Event) => { this.#linkDownDelay = (e.target as any).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>`
                    : nothing}
                ${this.#linkMonitoring == 'arp'
                    ? html`
                        <pf-v6-form-group>
                            <label slot="label" for=${idPrefix + "-monitoring-targets-input"}>${_("Monitoring targets")}</label>
                            <pf-v6-text-input id=${idPrefix + "-monitoring-targets-input"}
                                .value=${this.#monitoringTargets || ''}
                                @change=${(e: Event) => { this.#monitoringTargets = (e.target as any).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>`
                    : nothing}
            </network-modal>`;
    }
}

export const getGhostSettings = ({ newIfaceName }: { newIfaceName: string }) => ({
    connection: {
        id: newIfaceName,
        autoconnect: true,
        type: "bond",
        uuid: uuidv4(),
        interface_name: newIfaceName,
    },
    bond: {
        options: {
            mode: "active-backup"
        },
        interface_name: newIfaceName
    }
});

declare global {
    interface HTMLElementTagNameMap {
        'network-bond-dialog': BondDialog;
    }
}
