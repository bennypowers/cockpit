/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';
import { getPackageManager } from "packagemanager";

import { dialogsContext, type Dialogs } from "dialogs.ts";
import { modelContext } from './model-context.ts';
import 'cockpit-components-inline-notification.ts';
import 'cockpit-components-typeahead-select.ts';
import { install_dialog } from "cockpit-components-install-dialog.ts";
import { read_os_release } from "os-release.js";

import {
    apply_group_member,
    syn_click,
    with_checkpoint, with_settings_checkpoint,
    connection_devices,
    settings_applier,
    show_unexpected_error,
} from './interfaces.js';
import { isNonPersistentMultiCon } from './utils.js';

const _ = cockpit.gettext;
// nm-dbus-interface.h
const NM_CAPABILITY_TEAM = 1;

/* MacMenu component */
@customElement('network-mac-menu')
export class MacMenu extends LitElement {
    @property() accessor idPrefix = '';
    @property({ attribute: false }) accessor model: any = null;
    @property() accessor mac = '';

    @state() accessor #optionsMap: { content: string; value: string }[] = [];

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#buildOptions();
    }

    override willUpdate(changed: Map<string, unknown>) {
        if (changed.has('model')) {
            this.#buildOptions();
        }
    }

    #buildOptions() {
        if (!this.model) return;

        const macs: Record<string, string[]> = {};
        this.model.list_interfaces().forEach((iface: any) => {
            if (iface.Device && iface.Device.HwAddress && iface.Device.HwAddress !== "00:00:00:00:00:00") {
                if (!macs[iface.Device.HwAddress])
                    macs[iface.Device.HwAddress] = [];
                macs[iface.Device.HwAddress].push(iface.Name);
            }
        });

        const optionsMapInit: { content: string; value: string }[] = [];
        Object.keys(macs).sort().forEach(mac => {
            optionsMapInit.push({
                content: cockpit.format("$0 ($1)", mac, macs[mac].join(", ")),
                value: mac,
            });
        });

        optionsMapInit.push(
            { content: _("Permanent"), value: "permanent" },
            { content: _("Preserve"), value: "preserve" },
            { content: _("Random"), value: "random" },
            { content: _("Stable"), value: "stable" },
        );
        this.#optionsMap = optionsMapInit;
    }

    override render() {
        return html`
            <cockpit-typeahead-select
                .toggleId=${this.idPrefix + "-mac-input"}
                scrollable
                placeholder=""
                creatable
                .createOptionMessage=${(val: string) => cockpit.format(_("Use $0"), val)}
                .selected=${this.mac}
                .selectOptions=${this.#optionsMap}
                @clear=${() => this.dispatchEvent(new CustomEvent('mac-change', { detail: undefined }))}
                @select=${(e: CustomEvent) => this.dispatchEvent(new CustomEvent('mac-change', { detail: e.detail }))}>
            </cockpit-typeahead-select>`;
    }
}

/* MemberInterfaceChoices component */
@customElement('network-member-choices')
export class MemberInterfaceChoices extends LitElement {
    @property() accessor idPrefix = '';
    @property({ attribute: false }) accessor memberChoices: Record<string, boolean> = {};
    @property({ attribute: false }) accessor model: any = null;
    @property({ attribute: false }) accessor group: any = null;

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <div class="pf-v6-l-stack" id=${this.idPrefix + "-interface-members-list"}>
                ${Object.keys(this.memberChoices).map(iface => html`
                    <input type="checkbox"
                        data-iface=${iface}
                        id=${this.idPrefix + "-interface-members-" + iface}
                        .checked=${this.memberChoices[iface]}
                        @change=${(e: Event) => {
                            const checked = (e.target as HTMLInputElement).checked;
                            this.dispatchEvent(new CustomEvent('members-change', {
                                detail: { ...this.memberChoices, [iface]: checked }
                            }));
                        }}>
                    <label for=${this.idPrefix + "-interface-members-" + iface}>${iface}</label>
                `)}
            </div>`;
    }
}

/* Name component */
@customElement('network-name-input')
export class NameInput extends LitElement {
    @property() accessor idPrefix = '';
    @property() accessor iface = '';

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <pf-v6-form-group>
                <label slot="label" for=${this.idPrefix + "-interface-name-input"}>${_("Name")}</label>
                <pf-v6-text-input id=${this.idPrefix + "-interface-name-input"}
                    .value=${this.iface}
                    @change=${(e: Event) => this.dispatchEvent(new CustomEvent('name-change', { detail: (e.target as any).value }))}>
                </pf-v6-text-input>
            </pf-v6-form-group>`;
    }
}

/* NetworkModal component */
@customElement('network-modal')
export class NetworkModal extends LitElement {
    @property() accessor dialogError = '';
    @property() accessor help: TemplateResult | typeof nothing = nothing;
    @property() accessor idPrefix = '';
    @property() accessor title = '';
    @property({ type: Boolean }) accessor isFormHorizontal = true;
    @property({ type: Boolean }) accessor isCreateDialog = false;
    @property({ type: Boolean }) accessor submitDisabled = false;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <pf-v6-modal id=${this.idPrefix + "-dialog"} position="top" variant="medium"
                open
                @close=${() => this.dialogs.close()}>
                <span slot="header">${this.title} ${this.help}</span>
                <pf-v6-form id=${this.idPrefix + "-body"}
                    @submit=${(e: Event) => {
                        e.preventDefault();
                        this.dispatchEvent(new Event('submit'));
                    }}
                    ?horizontal=${this.isFormHorizontal}>
                    ${this.dialogError
                        ? html`<cockpit-modal-error id=${this.idPrefix + "-error"}
                                    dialogError=${_("Failed to save settings")}
                                    dialogErrorDetail=${this.dialogError}></cockpit-modal-error>`
                        : nothing}
                    <slot></slot>
                </pf-v6-form>
                <pf-v6-button slot="footer" variant="primary" id=${this.idPrefix + "-save"}
                    ?disabled=${this.submitDisabled}
                    @click=${() => this.dispatchEvent(new Event('submit'))}>
                    ${this.isCreateDialog ? _("Add") : _("Save")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link" id=${this.idPrefix + "-cancel"}
                    @click=${() => this.dialogs.close()}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

/* NetworkAction component */
@customElement('network-action')
export class NetworkAction extends LitElement {
    @property() accessor buttonText = '';
    @property({ attribute: false }) accessor iface: any = null;
    @property({ attribute: false }) accessor connectionSettings: any = null;
    @property() accessor type = '';

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @consume({ context: modelContext, subscribe: true })
    accessor model: any;

    override createRenderRoot() {
        return this;
    }

    #getName() {
        let name;
        for (let i = 0; i < 100; i++) {
            name = this.type + i;
            if (!this.model.find_interface(name))
                break;
        }
        return name;
    }

    override render() {
        if (!this.model) return nothing;

        if (this.type == "team" && !this.model.get_manager().Capabilities.includes(NM_CAPABILITY_TEAM))
            return nothing;

        const con = this.iface && this.iface.MainConnection;
        const dev = this.iface && this.iface.Device;
        const newIfaceName = !this.iface ? this.#getName() : undefined;

        let settings = this.connectionSettings;
        if (!settings) {
            if (this.type == 'bond') {
                // lazy import to avoid circular deps
                import('./bond.ts').then(m => { settings = m.getGhostSettings({ newIfaceName }); this.requestUpdate(); });
                return nothing;
            }
            if (this.type == 'vlan') {
                import('./vlan.ts').then(m => { settings = m.getGhostSettings(); this.requestUpdate(); });
                return nothing;
            }
            if (this.type == 'team') {
                import('./team.ts').then(m => { settings = m.getGhostSettings({ newIfaceName }); this.requestUpdate(); });
                return nothing;
            }
            if (this.type == 'bridge') {
                import('./bridge.ts').then(m => { settings = m.getGhostSettings({ newIfaceName }); this.requestUpdate(); });
                return nothing;
            }
            if (this.type == 'wg') {
                import('./wireguard.ts').then(m => { settings = m.getWireGuardGhostSettings({ newIfaceName }); this.requestUpdate(); });
                return nothing;
            }
        }

        const properties = { connection: con, dev, settings };

        const show = () => {
            const resolveDeps = async () => {
                if (this.type === 'wg') {
                    try {
                        await cockpit.script("command -v wg");
                    } catch {
                        const os_release = await read_os_release();
                        try {
                            await getPackageManager();
                            if (os_release.PLATFORM_ID !== "platform:el8")
                                await install_dialog("wireguard-tools");
                        } catch (exc) {
                            console.log("no package manager support");
                        }
                    }
                }
            };

            resolveDeps()
                .then(() => {
                    let dlg: TemplateResult | null = null;
                    if (this.type == 'bond')
                        dlg = html`<network-bond-dialog .connection=${con} .dev=${dev} .settings=${settings}></network-bond-dialog>`;
                    else if (this.type == 'vlan')
                        dlg = html`<network-vlan-dialog .connection=${con} .dev=${dev} .settings=${settings}></network-vlan-dialog>`;
                    else if (this.type == 'team')
                        dlg = html`<network-team-dialog .connection=${con} .dev=${dev} .settings=${settings}></network-team-dialog>`;
                    else if (this.type == 'bridge')
                        dlg = html`<network-bridge-dialog .connection=${con} .dev=${dev} .settings=${settings}></network-bridge-dialog>`;
                    else if (this.type == 'wg')
                        dlg = html`<network-wireguard-dialog .connection=${con} .dev=${dev} .settings=${settings}></network-wireguard-dialog>`;
                    else if (this.type == 'mtu')
                        dlg = html`<network-mtu-dialog .connection=${con} .dev=${dev} .settings=${settings}></network-mtu-dialog>`;
                    else if (this.type == 'mac')
                        dlg = html`<network-mac-dialog .connection=${con} .dev=${dev} .settings=${settings}></network-mac-dialog>`;
                    else if (this.type == 'teamport')
                        dlg = html`<network-teamport-dialog .connection=${con} .dev=${dev} .settings=${settings}></network-teamport-dialog>`;
                    else if (this.type == 'bridgeport')
                        dlg = html`<network-bridgeport-dialog .connection=${con} .dev=${dev} .settings=${settings}></network-bridgeport-dialog>`;
                    else if (this.type == 'ipv4')
                        dlg = html`<network-ip-settings-dialog topic="ipv4" .connection=${con} .dev=${dev} .settings=${settings}></network-ip-settings-dialog>`;
                    else if (this.type == 'ipv6')
                        dlg = html`<network-ip-settings-dialog topic="ipv6" .connection=${con} .dev=${dev} .settings=${settings}></network-ip-settings-dialog>`;

                    if (dlg)
                        this.dialogs.show(dlg);
                })
                .catch(err => console.error("NetworkAction Dialog failed:", err));
        };

        return html`
            <pf-v6-button id=${"networking-" + (!this.iface ? "add-" : "edit-") + this.type}
                ?inline=${!!this.iface}
                variant=${!this.iface ? "secondary" : "link"}
                @click=${syn_click(this.model, show)}>
                ${this.buttonText || _("edit")}
            </pf-v6-button>`;
    }
}

/* Utility function used by dialog components */
function reactivateConnection({ con, dev }: { con: any; dev: any }) {
    if (con.Settings.connection.interface_name &&
        con.Settings.connection.interface_name != dev.Interface) {
        return dev.disconnect()
            .then(() => con.activate(null, null))
            .catch(show_unexpected_error);
    } else {
        return con.activate(dev, null)
            .catch(show_unexpected_error);
    }
}

export function dialogSave({ model, dev, connection, members, membersInit, settings, setDialogError, onClose }: any) {
    const apply_settings = settings_applier(model, dev, connection);
    const iface = settings.connection.interface_name ?? dev?.Interface;
    const type = settings.connection.type;
    const membersChanged = members ? Object.keys(membersInit).some((iface: string) => membersInit[iface] != members[iface]) : false;

    model.set_operation_in_progress(true);

    const modify = () => {
        return ((members !== undefined)
            ? apply_group_member(members,
                model,
                apply_settings,
                connection,
                settings,
                type)
            : apply_settings(settings))
            .then(() => {
                onClose();
                if (connection && iface)
                    cockpit.location.go([iface]);
                if (connection && dev?.ActiveConnection?.Connection === connection && !isNonPersistentMultiCon(connection)) {
                    return reactivateConnection({ con: connection, dev });
                }
            })
            .catch((ex: any) => setDialogError(typeof ex === 'string' ? ex : ex.message))
            .then(() => model.set_operation_in_progress(false));
    };
    if (connection) {
        with_settings_checkpoint(model, modify,
            {
                ...(type != 'vlan' && {
                    devices: (membersChanged ? [] : connection_devices(connection))
                }),
                hack_does_add_or_remove: type == 'vlan' || membersChanged || isNonPersistentMultiCon(connection),
                rollback_on_failure: type !== 'vlan' && membersChanged
            });
    } else {
        try {
            with_checkpoint(
                model,
                modify,
                {
                    fail_text: cockpit.format(_("Creating this $0 will break the connection to the server, and will make the administration UI unavailable."), type == 'vlan' ? 'VLAN' : type),
                    anyway_text: _("Create it"),
                    hack_does_add_or_remove: true,
                    rollback_on_failure: type != 'vlan',
                });
        } catch (e: any) {
            setDialogError(typeof e === 'string' ? e : e.message);
        }
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'network-mac-menu': MacMenu;
        'network-member-choices': MemberInterfaceChoices;
        'network-name-input': NameInput;
        'network-modal': NetworkModal;
        'network-action': NetworkAction;
    }
}
