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

const _ = cockpit.gettext;

@customElement('network-teamport-dialog')
export class TeamPortDialog extends LitElement {
    @property({ attribute: false }) accessor connection: any = null;
    @property({ attribute: false }) accessor dev: any = null;
    @property({ attribute: false }) accessor settings: any = null;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @consume({ context: modelContext, subscribe: true })
    accessor model: any;

    @state() accessor #priority: any = '';
    @state() accessor #sticky = false;
    @state() accessor #key: any = '';
    @state() accessor #dialogError: string | undefined = undefined;
    #teamMode = '';

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        const group_settings = this.connection.Groups[0].Settings;
        const group_config = group_settings.team.config;
        this.#teamMode = group_config.runner.name;
        const config = this.settings.team_port.config || {};

        this.#priority = this.#teamMode == 'activebackup' ? config.prio : config.lacp_prio;
        this.#sticky = config.sticky;
        this.#key = config.lacp_key;
    }

    #onSubmit() {
        const config = this.settings.team_port.config || {};

        const createSettingsObj = () => ({
            ...this.settings,
            team_port: {
                config: {
                    ...config,
                    ...(this.#teamMode == 'activebackup' && { prio: this.#priority, sticky: this.#sticky }),
                    ...(this.#teamMode == 'lacp' && { lacp_prio: this.#priority, lacp_key: this.#key }),
                }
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
        const idPrefix = "network-team-port-settings";

        return html`
            <network-modal .dialogError=${this.#dialogError || ''}
                idPrefix=${idPrefix}
                title=${_("Team port settings")}
                @submit=${() => this.#onSubmit()}>
                <pf-v6-form-group>
                    <label slot="label" for=${idPrefix + "-" + this.#teamMode + "-prio-input"}>${_("Priority")}</label>
                    <pf-v6-text-input id=${idPrefix + "-" + this.#teamMode + "-prio-input"}
                        .value=${String(this.#priority ?? '')}
                        @change=${(e: Event) => { this.#priority = (e.target as any).value }}>
                    </pf-v6-text-input>
                </pf-v6-form-group>
                ${this.#teamMode == 'activebackup'
                    ? html`
                        <pf-v6-form-group>
                            <input type="checkbox" id=${idPrefix + "-activebackup-sticky-input"}
                                .checked=${this.#sticky}
                                @change=${(e: Event) => { this.#sticky = (e.target as HTMLInputElement).checked }}>
                            <label for=${idPrefix + "-activebackup-sticky-input"}>${_("Sticky")}</label>
                        </pf-v6-form-group>`
                    : nothing}
                ${this.#teamMode == 'lacp'
                    ? html`
                        <pf-v6-form-group>
                            <label slot="label" for=${idPrefix + "-" + this.#teamMode + "-key-input"}>${_("LACP key")}</label>
                            <pf-v6-text-input id=${idPrefix + "-" + this.#teamMode + "-key-input"}
                                .value=${String(this.#key ?? '')}
                                @change=${(e: Event) => { this.#key = (e.target as any).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>`
                    : nothing}
            </network-modal>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'network-teamport-dialog': TeamPortDialog;
    }
}
