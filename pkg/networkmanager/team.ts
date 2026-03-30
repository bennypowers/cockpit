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

export const team_runner_choices = [
    { choice: 'roundrobin', title: _("Round robin") },
    { choice: 'activebackup', title: _("Active backup") },
    { choice: 'loadbalance', title: _("Load balancing") },
    { choice: 'broadcast', title: _("Broadcast") },
    { choice: 'lacp', title: _("802.3ad LACP") },
];

export const team_balancer_choices = [
    { choice: 'none', title: _("Passive") },
    { choice: 'basic', title: _("Active") }
];

export const team_watch_choices = [
    { choice: 'ethtool', title: _("Ethtool") },
    { choice: 'arp-ping', title: _("ARP ping") },
    { choice: 'nsna-ping', title: _("NSNA ping") }
];

@customElement('network-team-dialog')
export class TeamDialog extends LitElement {
    @property({ attribute: false }) accessor connection: any = null;
    @property({ attribute: false }) accessor dev: any = null;
    @property({ attribute: false }) accessor settings: any = null;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @consume({ context: modelContext, subscribe: true })
    accessor model: any;

    @state() accessor #balancer: any = undefined;
    @state() accessor #dialogError: string | undefined = undefined;
    @state() accessor #iface = '';
    @state() accessor #linkDownDelay = 0;
    @state() accessor #linkWatch = 'ethtool';
    @state() accessor #linkUpDelay = 0;
    @state() accessor #memberChoices: Record<string, boolean> = {};
    @state() accessor #runner = 'activebackup';
    @state() accessor #pingTarget = '';
    @state() accessor #pingInterval = 100;
    @state() accessor #primary: any = undefined;
    #memberChoicesInit: Record<string, boolean> = {};

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        const config = this.settings.team.config || {};
        if (!config.runner) config.runner = {};
        if (!config.runner.name) config.runner.name = "activebackup";
        if (!config.link_watch) config.link_watch = {};
        if (!config.link_watch.name) config.link_watch.name = "ethtool";
        if (config.link_watch.interval === undefined) config.link_watch.interval = 100;
        if (config.link_watch.delay_up === undefined) config.link_watch.delay_up = 0;
        if (config.link_watch.delay_down === undefined) config.link_watch.delay_down = 0;

        this.#iface = this.settings.connection.interface_name;
        this.#balancer = config.balancer;
        this.#linkDownDelay = config.link_watch.delay_down;
        this.#linkWatch = config.link_watch.name;
        this.#linkUpDelay = config.link_watch.delay_up;
        this.#runner = config.runner.name;
        this.#pingTarget = config.link_watch.target_host;
        this.#pingInterval = config.link_watch.interval;

        this.#memberChoicesInit = {};
        member_interface_choices(this.model, this.connection).forEach((iface: any) => {
            this.#memberChoicesInit[iface.Name] = !!member_connection_for_interface(this.connection, iface);
        });
        this.#memberChoices = { ...this.#memberChoicesInit };
    }

    #onSubmit() {
        const config = this.settings.team.config || {};

        const createSettingsObj = () => ({
            ...this.settings,
            connection: {
                ...this.settings.connection,
                id: this.#iface,
                interface_name: this.#iface,
            },
            team: {
                ...this.settings.team,
                interface_name: this.#iface,
                config: {
                    ...this.settings.team.config,
                    link_watch: {
                        name: this.#linkWatch,
                        ...(this.#linkWatch == 'ethtool' && {
                            delay_up: this.#linkUpDelay,
                            delay_down: this.#linkDownDelay,
                        }),
                        ...(this.#linkWatch != 'ethtool' && {
                            interval: this.#pingInterval,
                            target_host: this.#pingTarget,
                        }),
                    },
                    runner: {
                        ...config.runner,
                        name: this.#runner,
                        ...((this.#runner == "loadbalance" || this.#runner == "lacp") && {
                            tx_balancer: this.#balancer == 'none' ? {} : this.#balancer
                        })
                    }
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
        const idPrefix = "network-team-settings";

        return html`
            <network-modal .dialogError=${this.#dialogError || ''}
                idPrefix=${idPrefix}
                title=${!this.connection ? _("Add team") : _("Edit team settings")}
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
                    <label slot="label" for=${idPrefix + "-runner-select"}>${_("Runner")}</label>
                    <select id=${idPrefix + "-runner-select"} class="pf-v6-c-form-control"
                        @change=${(e: Event) => { this.#runner = (e.target as HTMLSelectElement).value }}>
                        ${team_runner_choices.map(choice => html`
                            <option value=${choice.choice} ?selected=${choice.choice === this.#runner}>${choice.title}</option>
                        `)}
                    </select>
                </pf-v6-form-group>
                ${(this.#runner == "loadbalance" || this.#runner == "lacp")
                    ? html`
                        <pf-v6-form-group>
                            <label slot="label" for=${idPrefix + "-balancer-select"}>${_("Balancer")}</label>
                            <select id=${idPrefix + "-balancer-select"} class="pf-v6-c-form-control"
                                @change=${(e: Event) => { this.#balancer = (e.target as HTMLSelectElement).value }}>
                                ${team_balancer_choices.map(choice => html`
                                    <option value=${choice.choice} ?selected=${choice.choice === this.#balancer}>${choice.title}</option>
                                `)}
                            </select>
                        </pf-v6-form-group>`
                    : nothing}
                ${this.#runner == "activebackup"
                    ? html`
                        <pf-v6-form-group>
                            <label slot="label" for=${idPrefix + "-primary-select"}>${_("Primary")}</label>
                            <select id=${idPrefix + "-primary-select"} class="pf-v6-c-form-control"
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
                    <label slot="label" for=${idPrefix + "-link-watch-select"}>${_("Link watch")}</label>
                    <select id=${idPrefix + "-link-watch-select"} class="pf-v6-c-form-control"
                        @change=${(e: Event) => { this.#linkWatch = (e.target as HTMLSelectElement).value }}>
                        ${team_watch_choices.map(choice => html`
                            <option value=${choice.choice} ?selected=${choice.choice === this.#linkWatch}>${choice.title}</option>
                        `)}
                    </select>
                </pf-v6-form-group>
                ${this.#linkWatch == 'ethtool'
                    ? html`
                        <pf-v6-form-group>
                            <label slot="label" for=${idPrefix + "-link-up-delay-input"}>${_("Link up delay")}</label>
                            <pf-v6-text-input id=${idPrefix + "-link-up-delay-input"}
                                class="network-number-field"
                                .value=${String(this.#linkUpDelay)}
                                @change=${(e: Event) => { this.#linkUpDelay = (e.target as any).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>
                        <pf-v6-form-group>
                            <label slot="label" for=${idPrefix + "-link-down-delay-input"}>${_("Link down delay")}</label>
                            <pf-v6-text-input id=${idPrefix + "-link-down-delay-input"}
                                class="network-number-field"
                                .value=${String(this.#linkDownDelay)}
                                @change=${(e: Event) => { this.#linkDownDelay = (e.target as any).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>`
                    : html`
                        <pf-v6-form-group>
                            <label slot="label" for=${idPrefix + "-ping-interval-input"}>${_("Ping interval")}</label>
                            <pf-v6-text-input id=${idPrefix + "-ping-interval-input"}
                                class="network-number-field"
                                .value=${String(this.#pingInterval)}
                                @change=${(e: Event) => { this.#pingInterval = (e.target as any).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>
                        <pf-v6-form-group>
                            <label slot="label" for=${idPrefix + "-ping-target-input"}>${_("Ping target")}</label>
                            <pf-v6-text-input id=${idPrefix + "-ping-target-input"}
                                .value=${this.#pingTarget || ''}
                                @change=${(e: Event) => { this.#pingTarget = (e.target as any).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>`}
            </network-modal>`;
    }
}

export const getGhostSettings = ({ newIfaceName }: { newIfaceName: string }) => ({
    connection: {
        id: newIfaceName,
        autoconnect: true,
        type: "team",
        uuid: uuidv4(),
        interface_name: newIfaceName,
    },
    team: {
        config: {},
        interface_name: newIfaceName
    }
});

declare global {
    interface HTMLElementTagNameMap {
        'network-team-dialog': TeamDialog;
    }
}
