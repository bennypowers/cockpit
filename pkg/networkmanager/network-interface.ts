/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import 'cockpit-components-table.ts';
import 'cockpit-components-dropdown.ts';
import 'cockpit-components-privileged.ts';
import { dialogsContext, type Dialogs } from "dialogs.ts";
import { modelContext } from './model-context.ts';
import './network-interface-members.ts';
import './dialogs-common.ts';
import './plots.ts';
import * as utils from "./utils.js";
import { distanceToNow } from "timeformat";
import { fmt_to_html } from 'utils.ts';

import {
    array_join,
    choice_title,
    complete_settings,
    connection_settings,
    free_member_connection,
    is_managed,
    render_active_connection,
    settings_applier,
    show_error_dialog,
    show_unexpected_error,
    syn_click,
    with_checkpoint,
} from './interfaces.js';
import { team_runner_choices, team_watch_choices } from './team.ts';
import { bond_mode_choices } from './bond.ts';
import { get_ip_method_choices } from './ip-settings.ts';

import {
    createDialogState,
    DialogError, DialogErrorMessage,
    DialogTextInput,
    DialogPasswordInput,
    DialogDropdownSelect,
    DialogActionButton, DialogCancelButton,
} from 'cockpit/dialog.ts';

const _ = cockpit.gettext;

@customElement('network-interface-page')
export class NetworkInterfacePage extends LitElement {
    @property({ type: Boolean }) accessor privileged = false;
    @property({ type: Boolean }) accessor operationInProgress = false;
    @property({ attribute: false }) accessor usage_monitor: any = null;
    @property({ attribute: false }) accessor plot_state: any = null;
    @property({ attribute: false }) accessor interfaces: any[] = [];
    @property({ attribute: false }) accessor iface: any = null;

    @consume({ context: modelContext, subscribe: true })
    accessor model: any;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #isScanning = false;
    @state() accessor #prevAPCount = 0;
    @state() accessor #networkSearch = '';
    #scanTimer: any = null;
    #stableAPOrder: string[] = [];

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        if (this.model) {
            this.model.addEventListener("changed", () => this.requestUpdate());
        }

        const dev = this.iface?.Device;
        if (dev?.DeviceType === '802-11-wireless') {
            utils.debug("Requesting initial WiFi scan for", this.iface.Name);
            dev.request_scan();
        }
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        if (this.#scanTimer) {
            clearTimeout(this.#scanTimer);
            this.#scanTimer = null;
        }
    }

    override willUpdate(changed: Map<PropertyKey, unknown>) {
        const dev = this.iface?.Device;
        const accessPointCount = dev?.DeviceType === '802-11-wireless' ? (dev.AccessPoints?.length || 0) : 0;

        if (this.#isScanning) {
            if (accessPointCount !== this.#prevAPCount && this.#prevAPCount !== 0) {
                this.#isScanning = false;
            }
            if (!this.#scanTimer) {
                this.#scanTimer = setTimeout(() => {
                    this.#isScanning = false;
                    this.#scanTimer = null;
                    this.requestUpdate();
                }, 5000);
            }
        } else {
            this.#prevAPCount = accessPointCount;
        }

        // Update stable AP order
        if (dev?.DeviceType === '802-11-wireless') {
            const accessPoints = dev.AccessPoints || [];
            const currentMACs = new Set(accessPoints.map((ap: any) => ap.HwAddress));
            const stableMACs = new Set(this.#stableAPOrder);
            const needsResort = currentMACs.size !== stableMACs.size ||
                ![...currentMACs].every(mac => stableMACs.has(mac));
            if (needsResort) {
                const sorted = [...accessPoints].sort((a: any, b: any) => b.Strength - a.Strength);
                this.#stableAPOrder = sorted.map((ap: any) => ap.HwAddress);
            }
        }
    }

    #createGhostConnectionSettings() {
        const settings: any = {
            connection: { interface_name: this.iface.Name },
            ipv4: { method: "auto", address_data: [], dns_data: [], dns_search: [], route_data: [] },
            ipv6: { method: "auto", address_data: [], dns_data: [], dns_search: [], route_data: [] }
        };
        complete_settings(settings, this.iface.Device);
        return settings;
    }

    #deleteConnections() {
        const iface = this.iface;
        const dev = iface.Device;
        const dev_name = iface.Name;

        function deleteConnectionAndMembers(con: any) {
            return Promise.all(con.Members.map((s: any) => free_member_connection(s))).then(() => con.delete_());
        }
        function deleteConnections(cons: any[]) {
            return Promise.all(cons.map(deleteConnectionAndMembers));
        }
        function deleteIfaceConnections(iface: any) {
            return deleteConnections(iface.Connections);
        }

        const location = cockpit.location;
        const modify = () => deleteIfaceConnections(iface)
            .then(() => location.go("/"))
            .catch(show_unexpected_error);

        if (iface) {
            with_checkpoint(this.model, modify, {
                devices: dev ? [dev] : [],
                fail_text: fmt_to_html(_("Deleting $0 will break the connection to the server, and will make the administration UI unavailable."), html`<b>${dev_name}</b>`),
                anyway_text: cockpit.format(_("Delete $0"), dev_name),
                hack_does_add_or_remove: true,
                rollback_on_failure: true
            });
        }
    }

    #connect() {
        const iface = this.iface;
        const dev = iface.Device;
        const dev_name = iface.Name;
        const ghostSettings = this.#createGhostConnectionSettings();

        if (!(iface.MainConnection || (dev && ghostSettings))) return;

        const modify = () => {
            if (iface.MainConnection)
                return iface.MainConnection.activate(dev, null).catch(show_unexpected_error);
            else
                return dev.activate_with_settings(ghostSettings, null).catch(show_unexpected_error);
        };

        with_checkpoint(this.model, modify, {
            devices: dev ? [dev] : [],
            fail_text: fmt_to_html(_("Switching on $0 will break the connection to the server, and will make the administration UI unavailable."), html`<b>${dev_name}</b>`),
            anyway_text: cockpit.format(_("Switch on $0"), dev_name)
        });
    }

    #disconnect() {
        const dev = this.iface.Device;
        const dev_name = this.iface.Name;

        if (!dev) {
            console.log("Trying to switch off without a device?");
            return;
        }

        const modify = () => dev.disconnect().catch((error: any) => show_unexpected_error(error));

        with_checkpoint(this.model, modify, {
            devices: [dev],
            fail_text: fmt_to_html(_("Switching off $0 will break the connection to the server, and will make the administration UI unavailable."), html`<b>${dev_name}</b>`),
            anyway_text: cockpit.format(_("Switch off $0"), dev_name)
        });
    }

    #renderDesc() {
        const dev = this.iface.Device;
        if (dev) {
            if (dev.DeviceType == 'ethernet' || dev.IdVendor || dev.IdModel)
                return cockpit.format("$IdVendor $IdModel $Driver", dev);
            else if (dev.DeviceType == 'bond') return _("Bond");
            else if (dev.DeviceType == 'team') return _("Team");
            else if (dev.DeviceType == 'vlan') return _("VLAN");
            else if (dev.DeviceType == 'bridge') return _("Bridge");
            else if (dev.Driver == 'wireguard') return "WireGuard";
            else return cockpit.format(_("Unknown \"$0\""), dev.DeviceType);
        } else if (this.iface) {
            const cs = connection_settings(this.iface.Connections[0]);
            if (cs.type == "bond") return _("Bond");
            else if (cs.type == "team") return _("Team");
            else if (cs.type == "vlan") return _("VLAN");
            else if (cs.type == "bridge") return _("Bridge");
            else if (cs.type == "wireguard") return "WireGuard";
            else if (cs.type) return cockpit.format(_("Unknown \"$0\""), cs.type);
            else return _("Unknown");
        }
        return _("Unknown");
    }

    #renderMac() {
        const dev = this.iface.Device;
        let mac;
        if (dev && dev.HwAddress)
            mac = dev.HwAddress;
        else if (this.iface?.MainConnection?.Settings?.ethernet?.assigned_mac_address)
            mac = this.iface.MainConnection.Settings.ethernet.assigned_mac_address;

        const can_edit_mac = (this.privileged && this.iface?.MainConnection &&
            (connection_settings(this.iface.MainConnection).type == "802-3-ethernet" ||
                connection_settings(this.iface.MainConnection).type == "bond"));

        if (can_edit_mac) {
            return html`<network-action type="mac" .iface=${this.iface} buttonText=${mac} .connectionSettings=${this.iface.MainConnection.Settings}></network-action>`;
        }
        return mac;
    }

    #renderConnectionSettingsRows(con: any, settings: any) {
        if (!(!this.iface.Device || is_managed(this.iface.Device)) || !settings) return [];

        let group_settings: any = null;
        if (con && con.Groups.length > 0)
            group_settings = con.Groups[0].Settings;

        const renderIpSettings = (topic: string) => {
            const params = settings[topic];
            const parts: string[] = [];

            if (params.method != "manual")
                parts.push(choice_title(get_ip_method_choices(topic), params.method, _("Unknown configuration")));

            const addr_is_extra = (params.method != "manual");
            const addrs: string[] = [];
            params.address_data?.forEach((a: any) => addrs.push(a.address + "/" + a.prefix));
            if (addrs.length > 0)
                parts.push(cockpit.format(addr_is_extra ? _("Additional address $val") : _("Address $val"), { val: addrs.join(", ") }));

            const gateway = params.gateway;
            if (gateway && gateway != "0.0.0.0" && gateway != "::")
                parts.push(cockpit.format(_("Gateway $gateway"), { gateway }));

            const dns_is_extra = (!params["ignore-auto-dns"] && params.method != "manual");
            if (params.dns_data?.length > 0)
                parts.push(cockpit.format(dns_is_extra ? _("Additional DNS $val") : _("DNS $val"), { val: params.dns_data.join(", ") }));
            if (params.dns_search?.length > 0)
                parts.push(cockpit.format(dns_is_extra ? _("Additional DNS search domains $val") : _("DNS search domains $val"), { val: params.dns_search.join(", ") }));

            return parts;
        };

        const renderSettingsRow = (title: string, rows: string[], configure: TemplateResult | typeof nothing) => html`
            <div class="pf-v6-c-description-list__group">
                <dt class="pf-v6-c-description-list__term">${title}</dt>
                <dd class="pf-v6-c-description-list__description" data-label=${title}>
                    ${rows.length
                        ? html`<span class="network-interface-settings-text">${rows.map((r, i) => i < rows.length - 1 ? html`${r}<br>` : r)}</span>`
                        : nothing}
                    ${this.privileged ? configure : nothing}
                </dd>
            </div>`;

        const result: TemplateResult[] = [];

        // Group
        if (con && con.Groups.length > 0) {
            result.push(html`
                <div class="pf-v6-c-description-list__group">
                    <dt class="pf-v6-c-description-list__term">${_("Group")}</dt>
                    <dd class="pf-v6-c-description-list__description" data-label="Group">
                        ${con.Groups.map((g: any) => g.Interfaces.map((i: any) =>
                            html`<pf-v6-button variant="link" inline @click=${() => cockpit.location.go([i.Name])}>${i.Name}</pf-v6-button>`
                        ))}
                    </dd>
                </div>`);
        }

        // Autoconnect
        if (settings.connection.autoconnect !== undefined) {
            result.push(html`
                <div class="pf-v6-c-description-list__group">
                    <dt class="pf-v6-c-description-list__term">${_("General")}</dt>
                    <dd class="pf-v6-c-description-list__description" data-label="General">
                        <input type="checkbox" id="autoreconnect"
                            ?disabled=${!this.privileged}
                            .checked=${settings.connection.autoconnect}
                            @change=${(e: Event) => {
                                settings.connection.autoconnect = (e.target as HTMLInputElement).checked;
                                settings_applier(this.model, this.iface.Device, con)(settings);
                            }}>
                        <label for="autoreconnect">${_("Connect automatically")}</label>
                    </dd>
                </div>`);
        }

        // IPv4/IPv6
        if (settings.ipv4)
            result.push(renderSettingsRow(_("IPv4"), renderIpSettings("ipv4"),
                html`<network-action type="ipv4" .iface=${this.iface} .connectionSettings=${settings}></network-action>`));
        if (settings.ipv6)
            result.push(renderSettingsRow(_("IPv6"), renderIpSettings("ipv6"),
                html`<network-action type="ipv6" .iface=${this.iface} .connectionSettings=${settings}></network-action>`));

        // MTU
        if (settings.ethernet) {
            const mtuRows = settings.ethernet.mtu ? [cockpit.format("$mtu", settings.ethernet)] : [_("Automatic")];
            result.push(renderSettingsRow(_("MTU"), mtuRows,
                html`<network-action type="mtu" .iface=${this.iface} .connectionSettings=${settings}></network-action>`));
        }

        // VLAN
        if (settings.vlan) {
            const vlanRows: string[] = [];
            vlanRows.push(cockpit.format(_("Parent $parent"), settings.vlan));
            vlanRows.push(cockpit.format(_("ID $id"), settings.vlan));
            result.push(renderSettingsRow(_("VLAN"), vlanRows,
                html`<network-action type="vlan" .iface=${this.iface} .connectionSettings=${settings}></network-action>`));
        }

        // Bridge
        if (settings.bridge) {
            const bridgeRows: string[] = [];
            if (settings.bridge.stp) {
                bridgeRows.push(_("Spanning tree protocol"));
                if (settings.bridge.priority != 32768) bridgeRows.push(cockpit.format(_("Priority $priority"), settings.bridge));
                if (settings.bridge.forward_delay != 15) bridgeRows.push(cockpit.format(_("Forward delay $forward_delay"), settings.bridge));
                if (settings.bridge.hello_time != 2) bridgeRows.push(cockpit.format(_("Hello time $hello_time"), settings.bridge));
                if (settings.bridge.max_age != 20) bridgeRows.push(cockpit.format(_("Maximum message age $max_age"), settings.bridge));
            }
            result.push(renderSettingsRow(_("Bridge"), bridgeRows,
                html`<network-action type="bridge" .iface=${this.iface} .connectionSettings=${settings}></network-action>`));
        }

        // Bridge port
        if (settings.bridge_port) {
            const bpRows: string[] = [];
            if (settings.bridge_port.priority != 32) bpRows.push(cockpit.format(_("Priority $priority"), settings.bridge_port));
            if (settings.bridge_port.path_cost != 100) bpRows.push(cockpit.format(_("Path cost $path_cost"), settings.bridge_port));
            if (settings.bridge_port.hairpin_mode) bpRows.push(_("Hairpin mode"));
            result.push(renderSettingsRow(_("Bridge port"), bpRows,
                html`<network-action type="bridgeport" .iface=${this.iface} .connectionSettings=${settings}></network-action>`));
        }

        // Bond
        if (settings.bond) {
            const bondRows: string[] = [];
            const parts = [];
            parts.push(choice_title(bond_mode_choices, settings.bond.options.mode, settings.bond.options.mode));
            if (settings.bond.options.arp_interval) parts.push(_("ARP monitoring"));
            if (parts.length > 0) bondRows.push(parts.join(", "));
            result.push(renderSettingsRow(_("Bond"), bondRows,
                html`<network-action type="bond" .iface=${this.iface} .connectionSettings=${settings}></network-action>`));
        }

        // Team
        if (settings.team) {
            const teamRows: string[] = [];
            const config = settings.team.config;
            const parts = [];
            if (config === null) {
                parts.push(_("Broken configuration"));
            } else {
                if (config.runner) parts.push(choice_title(team_runner_choices, config.runner.name, config.runner.name));
                if (config.link_watch && config.link_watch.name != "ethtool")
                    parts.push(choice_title(team_watch_choices, config.link_watch.name, config.link_watch.name));
            }
            if (parts.length > 0) teamRows.push(parts.join(", "));
            result.push(renderSettingsRow(_("Team"), teamRows,
                html`<network-action type="team" .iface=${this.iface} .connectionSettings=${settings}></network-action>`));
        }

        // Team port
        if (settings.team_port && group_settings?.team?.config?.runner &&
            (group_settings.team.config.runner.name == "activebackup" || group_settings.team.config.runner.name == "lacp")) {
            const tpRows: string[] = [];
            if (settings.team_port.config === null) tpRows.push(_("Broken configuration"));
            result.push(renderSettingsRow(_("Team port"), tpRows,
                html`<network-action type="teamport" .iface=${this.iface} .connectionSettings=${settings}></network-action>`));
        }

        // WireGuard
        if (settings.wireguard) {
            result.push(renderSettingsRow(_("WireGuard"), [],
                html`<network-action type="wg" .iface=${this.iface} .connectionSettings=${settings}></network-action>`));
        }

        return result;
    }

    #renderWiFiNetworks() {
        const dev = this.iface?.Device;
        if (!dev || dev.DeviceType !== '802-11-wireless') return nothing;

        const accessPoints = dev.AccessPoints || [];
        if (accessPoints.length === 0) return nothing;

        const activeSSID = dev.ActiveAccessPoint ? dev.ActiveAccessPoint.Ssid : null;

        const connectToAP = async (ap: any) => {
            cockpit.assert(ap.Ssid);
            utils.debug("Connecting to", ap.Ssid);
            try {
                if (ap.Connection) {
                    await ap.Connection.activate(dev, ap);
                    await dev.wait_connection(ap.Ssid);
                    return;
                }
                const isSecured = !!(ap.WpaFlags || ap.RsnFlags);
                if (isSecured) {
                    this.dialogs.show(html`<wifi-connect-dialog .dev=${dev} .ap=${ap} ssid=${ap.Ssid} .model=${this.model}></wifi-connect-dialog>`);
                    return;
                }
                const settings = {
                    connection: { id: ap.Ssid, type: "802-11-wireless", autoconnect: true },
                    "802-11-wireless": { ssid: utils.ssid_to_nm(ap.Ssid), mode: "infrastructure" }
                };
                await dev.activate_with_settings(settings, null);
                await dev.wait_connection(ap.Ssid);
            } catch (error: any) {
                const errorMsg = error.reason === 7
                    ? _("Network password is not stored. Please forget and reconnect to this network.")
                    : error.toString();
                show_error_dialog(cockpit.format(_("Failed to connect to $0"), ap.Ssid), errorMsg);
            }
        };

        const forgetNetwork = (ap: any) => {
            if (ap.Connection) {
                ap.Connection.delete_()
                    .then(() => utils.debug("Forgot network", ap.Ssid))
                    .catch(show_unexpected_error);
            }
        };

        let filteredVisibleAPs = dev.visibleSsids;
        if (this.#networkSearch) {
            const searchLower = this.#networkSearch.toLowerCase();
            filteredVisibleAPs = dev.visibleSsids.filter((ap: any) => ap.Ssid.toLowerCase().includes(searchLower));
        }

        const rows = filteredVisibleAPs.map((ap: any, index: number) => {
            const isActive = activeSSID && ap.Ssid === activeSSID;
            const isSecured = !!(ap.WpaFlags || ap.RsnFlags);

            const nameContent = html`${ap.Ssid}${isActive ? html` <pf-v6-icon icon="plug" set="fas" class="nm-icon-connected"></pf-v6-icon>` : nothing}${!isActive && ap.Connection ? html` <pf-v6-icon icon="thumbtack" set="fas" class="nm-icon-known"></pf-v6-icon>` : nothing}`;

            const timestamp = ap.Connection?.Settings?.connection?.timestamp || 0;
            const nameColumn = timestamp > 0
                ? html`<span title=${cockpit.format(_("Last connected: $0"), distanceToNow(timestamp * 1000))}>${nameContent}</span>`
                : nameContent;

            const signalColumn = html`
                <div class="pf-v6-c-progress pf-m-sm">
                    <div class="pf-v6-c-progress__bar" role="progressbar" aria-valuenow=${ap.Strength} aria-label=${_("Signal strength")}>
                        <div class="pf-v6-c-progress__indicator" style="width: ${ap.Strength}%;"></div>
                    </div>
                    <span class="pf-v6-c-progress__measure">${ap.Strength}%</span>
                </div>`;

            let actionColumn;
            if (isActive) {
                actionColumn = html`
                    <cockpit-privileged-button excuse=${_("Not permitted to disconnect network")}
                        variant="danger" buttonId=${"wifi-disconnect-" + index}
                        @click=${() => dev.disconnect().catch(show_unexpected_error)}>
                        ${_("Disconnect")}
                    </cockpit-privileged-button>`;
            } else {
                actionColumn = html`
                    <cockpit-privileged-button excuse=${_("Not permitted to connect to network")}
                        buttonId=${"wifi-connect-" + index}
                        @click=${() => connectToAP(ap)}>
                        ${_("Connect")}
                    </cockpit-privileged-button>
                    ${ap.Connection
                        ? html`
                            <cockpit-kebab-dropdown toggleButtonId=${"wifi-kebab-" + index} ?disabled=${!this.privileged}>
                                <pf-v6-menu-item class="pf-m-danger" @click=${() => forgetNetwork(ap)}>
                                    ${_("Forget")}
                                </pf-v6-menu-item>
                            </cockpit-kebab-dropdown>`
                        : nothing}`;
            }

            return {
                columns: [
                    { title: nameColumn, sortKey: ap.Ssid, header: true },
                    { title: html`<pf-v6-icon icon=${isSecured ? "lock" : "lock-open"} set="fas"></pf-v6-icon> ${ap.Mode}`, sortKey: ap.Mode },
                    { title: signalColumn, sortKey: String(ap.Strength).padStart(3, '0') },
                    { title: cockpit.format_bits_per_sec(ap.MaxBitrate * 1000) },
                    { title: actionColumn },
                ],
                props: { key: ap.HwAddress, "data-ssid": ap.Ssid, "data-known": !!ap.Connection }
            };
        });

        if (dev.hiddenAPCount > 0) {
            const hiddenLabel = cockpit.ngettext("$0 hidden network", "$0 hidden networks", dev.hiddenAPCount);
            rows.push({
                columns: [
                    { title: cockpit.format(hiddenLabel, dev.hiddenAPCount), sortKey: "zzz-hidden", header: true },
                    { title: "" }, { title: "" }, { title: "" }, { title: "" },
                ],
                props: { key: "hidden-networks", "data-hidden": true }
            });
        }

        return html`
            <pf-v6-card plain id="network-interface-wifi-networks">
                <div slot="header" class="pf-v6-l-flex" style="justify-content: space-between; align-items: center;">
                    <h2>${_("Available networks")}</h2>
                    <div class="pf-v6-l-flex">
                        ${dev.visibleSsids.length >= 3
                            ? html`<input type="search" class="pf-v6-c-form-control"
                                placeholder=${_("Filter")}
                                .value=${this.#networkSearch}
                                @input=${(e: Event) => { this.#networkSearch = (e.target as HTMLInputElement).value }}>`
                            : nothing}
                        <pf-v6-button variant="secondary"
                            @click=${() => this.dialogs.show(html`<wifi-connect-dialog .dev=${dev} .model=${this.model}></wifi-connect-dialog>`)}>
                            <pf-v6-icon icon="plus" set="fas"></pf-v6-icon>
                            ${_("Connect to hidden network")}
                        </pf-v6-button>
                        <pf-v6-button variant="secondary"
                            ?disabled=${this.#isScanning}
                            @click=${() => { this.#isScanning = true; dev.request_scan() }}>
                            ${this.#isScanning
                                ? html`<span class="pf-v6-c-spinner pf-m-md" role="progressbar"><span class="pf-v6-c-spinner__clipper"></span></span>`
                                : html`<pf-v6-icon icon="redo" set="fas"></pf-v6-icon>`}
                            ${_("Refresh")}
                        </pf-v6-button>
                    </div>
                </div>
                <cockpit-listing-table aria-label=${_("Available networks")}
                    variant="compact"
                    .columns=${[
                        { title: _("Network"), header: true, sortable: true },
                        { title: _("Mode") },
                        { title: _("Signal"), sortable: true },
                        { title: _("Rate") },
                        { title: "", props: { screenReaderText: _("Actions") } },
                    ]}
                    .rows=${rows}>
                </cockpit-listing-table>
            </pf-v6-card>`;
    }

    #renderConnectionMembers(con: any) {
        const rx_plot_data = {
            direct: "network.interface.in.bytes",
            internal: "network.interface.rx",
            units: "bytes", derive: "rate", factor: 8
        };
        const tx_plot_data = {
            direct: "network.interface.out.bytes",
            internal: "network.interface.tx",
            units: "bytes", derive: "rate", factor: 8
        };

        const dev_name = this.iface.Name;
        const cs = con && connection_settings(con);

        if (!con || (cs.type != "bond" && cs.type != "team" && cs.type != "bridge")) {
            this.plot_state.plot_instances('rx', rx_plot_data, [dev_name], true);
            this.plot_state.plot_instances('tx', tx_plot_data, [dev_name], true);
            return nothing;
        }

        const memberIfaces: Record<string, boolean> = {};
        const members: Record<string, any> = {};
        const plot_ifaces: string[] = [];

        con.Members.forEach((member_con: any) => {
            member_con.Interfaces.forEach((iface: any) => {
                if (iface.MainConnection != member_con) return;
                const dev = iface.Device;
                if (dev && !is_managed(dev)) return;
                plot_ifaces.push(iface.Name);
                this.usage_monitor.add(iface.Name);
                members[iface.Name] = iface;
                memberIfaces[iface.Name] = true;
            });
        });

        this.plot_state.plot_instances('rx', rx_plot_data, plot_ifaces, true);
        this.plot_state.plot_instances('tx', tx_plot_data, plot_ifaces, true);

        const sorted_members = Object.keys(members).sort().map(name => members[name]);

        return html`
            <network-interface-members
                .members=${sorted_members}
                .memberIfaces=${memberIfaces}
                .interfaces=${this.interfaces}
                .iface=${this.iface}
                .usage_monitor=${this.usage_monitor}
                ?privileged=${this.privileged}>
            </network-interface-members>`;
    }

    override render() {
        const dev = this.iface.Device;
        const dev_name = this.iface.Name;
        const isManaged = this.iface && (!dev || is_managed(dev));

        let ghostSettings = null;
        let connectionSettings: any = null;
        if (this.iface) {
            if (this.iface.MainConnection) {
                connectionSettings = this.iface.MainConnection.Settings;
            } else {
                ghostSettings = this.#createGhostConnectionSettings();
                connectionSettings = ghostSettings;
            }
        }

        let onoff = nothing;
        if (isManaged) {
            onoff = html`
                <cockpit-privileged-button excuse=${_("Not permitted to configure network devices")}
                    buttonId="interface-switch">
                    <pf-v6-switch id="interface-switch"
                        ?checked=${!!(dev && dev.ActiveConnection)}
                        ?disabled=${!this.iface || (dev && dev.State == 20) || !this.privileged}
                        aria-label=${_("Enable or disable the device")}
                        @change=${(e: Event) => (e.target as any).checked ? this.#connect() : this.#disconnect()}>
                    </pf-v6-switch>
                </cockpit-privileged-button>`;
        }

        const isDeletable = (this.iface && !dev) || (dev && (dev.DeviceType == 'bond' ||
            dev.DeviceType == 'team' || dev.DeviceType == 'vlan' ||
            dev.DeviceType == 'bridge' || dev.DeviceType == 'wireguard'));

        const settingsRows = this.#renderConnectionSettingsRows(this.iface.MainConnection, connectionSettings);

        return html`
            <div class="pf-v6-c-page pf-m-no-sidebar" id="network-interface"
                data-test-wait=${this.operationInProgress || nothing}>
                <div class="pf-v6-c-page__main-breadcrumb" style="position: sticky; top: 0; z-index: 1;">
                    <nav class="pf-v6-c-breadcrumb" aria-label="breadcrumb">
                        <ol class="pf-v6-c-breadcrumb__list">
                            <li class="pf-v6-c-breadcrumb__item">
                                <a class="pf-v6-c-breadcrumb__link" href="#/">${_("Networking")}</a>
                            </li>
                            <li class="pf-v6-c-breadcrumb__item">
                                <span class="pf-v6-c-breadcrumb__link pf-m-current">${dev_name}</span>
                            </li>
                        </ol>
                    </nav>
                </div>
                <section class="pf-v6-c-page__main-section">
                    <network-plots .plot_state=${this.plot_state}></network-plots>
                </section>
                <section class="pf-v6-c-page__main-section">
                    <div class="pf-v6-l-gallery pf-m-gutter">
                        <pf-v6-card plain class="network-interface-details">
                            <div slot="header" class="pf-v6-l-flex" style="justify-content: space-between; align-items: center;">
                                <div class="network-interface-details-title">
                                    <span id="network-interface-name">${dev_name}</span>
                                    <span id="network-interface-hw">${this.#renderDesc()}</span>
                                    <span id="network-interface-mac">${this.#renderMac()}</span>
                                </div>
                                <div>
                                    ${isDeletable && isManaged
                                        ? html`<pf-v6-button variant="danger"
                                            id="network-interface-delete"
                                            @click=${syn_click(this.model, () => this.#deleteConnections())}>
                                            ${_("Delete")}
                                        </pf-v6-button>`
                                        : nothing}
                                    ${onoff}
                                </div>
                            </div>
                            <div>
                                <dl id="network-interface-settings" class="pf-v6-c-description-list pf-m-horizontal-on-sm network-interface-settings">
                                    ${this.iface.MainConnection && this.iface.MainConnection.Groups.length == 0
                                        ? html`
                                            <div class="pf-v6-c-description-list__group">
                                                <dt class="pf-v6-c-description-list__term">${_("Status")}</dt>
                                                <dd class="pf-v6-c-description-list__description networking-interface-status" data-label="Status">
                                                    ${[render_active_connection(dev, true, false),
                                                        !dev ? _("Inactive") : (isManaged && dev.State != 100 ? dev.StateText : null)]
                                                        .filter(Boolean).join(", ")}
                                                </dd>
                                            </div>`
                                        : nothing}
                                    ${dev && dev.Carrier !== undefined
                                        ? html`
                                            <div class="pf-v6-c-description-list__group">
                                                <dt class="pf-v6-c-description-list__term">${_("Carrier")}</dt>
                                                <dd class="pf-v6-c-description-list__description" data-label="Carrier">
                                                    ${dev.Carrier ? (dev.Speed ? cockpit.format_bits_per_sec(dev.Speed * 1e6) : _("Yes")) : _("No")}
                                                </dd>
                                            </div>`
                                        : nothing}
                                    ${settingsRows}
                                </dl>
                            </div>
                            ${!isManaged ? html`<div>${_("This device cannot be managed here.")}</div>` : nothing}
                        </pf-v6-card>
                        ${this.#renderWiFiNetworks()}
                        ${this.#renderConnectionMembers(this.iface.MainConnection)}
                    </div>
                </section>
            </div>`;
    }
}

/* WiFi Connect Dialog */
@customElement('wifi-connect-dialog')
export class WiFiConnectDialog extends LitElement {
    @property({ attribute: false }) accessor dev: any = null;
    @property({ attribute: false }) accessor model: any = null;
    @property() accessor ssid = '';
    @property({ attribute: false }) accessor ap: any = null;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #ssidVal = '';
    @state() accessor #security = 'wpa-psk';
    @state() accessor #password = '';
    @state() accessor #error = '';
    @state() accessor #errorDetail = '';
    @state() accessor #submitting = false;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#ssidVal = this.ssid || '';
        if (this.model) {
            this.model.addEventListener("changed", () => this.requestUpdate());
        }
    }

    get #isHidden() {
        return !this.ssid;
    }

    async #onConnect() {
        const ssid = this.#isHidden ? this.#ssidVal : this.ssid;
        const security = this.#security;
        const password = this.#password;

        if (this.#isHidden && ssid.trim() === "") {
            this.#error = _("Failed to connect");
            this.#errorDetail = _("SSID can not be empty");
            return;
        }
        if ((!this.#isHidden || security != "none") && password.trim() === "") {
            this.#error = _("Failed to connect");
            this.#errorDetail = _("Password can not be empty");
            return;
        }

        this.#submitting = true;
        utils.debug("Connecting to", ssid, this.#isHidden ? `with security ${security}` : "with password");

        const settings: any = {
            connection: { id: ssid, type: "802-11-wireless", autoconnect: true },
            "802-11-wireless": { ssid: utils.ssid_to_nm(ssid), mode: "infrastructure" },
        };

        if (this.#isHidden) settings["802-11-wireless"].hidden = true;

        if (!this.#isHidden || security !== "none") {
            settings["802-11-wireless-security"] = {
                "key-mgmt": this.#isHidden ? security : "wpa-psk",
                psk: password,
            };
        }

        let connection: any = null;
        try {
            const result = await this.dev.activate_with_settings(settings, null);
            connection = result.connection;
            await this.dev.wait_connection(ssid);
            this.dialogs.close();
        } catch (err: any) {
            connection?.delete_().catch((e: any) => utils.debug("Failed to delete failed connection:", e));
            this.#error = _("Failed to connect");
            this.#errorDetail = err.reason === 7 ? _("Check your password.") : err.toString();
        } finally {
            this.#submitting = false;
        }
    }

    override render() {
        const idPrefix = "network-wifi-connect";

        return html`
            <pf-v6-modal id=${idPrefix + "-dialog"} position="top" variant="small" open
                @close=${() => this.dialogs.close()}>
                <span slot="header">${this.#isHidden ? _("Connect to hidden network") : cockpit.format(_("Connect to $0"), this.ssid)}</span>
                ${this.#error
                    ? html`<pf-v6-alert variant="danger" inline><span slot="header">${this.#error}</span><p>${this.#errorDetail}</p></pf-v6-alert>`
                    : nothing}
                <pf-v6-form id=${idPrefix + "-body"} @submit=${(e: Event) => e.preventDefault()} horizontal>
                    ${this.#isHidden
                        ? html`
                            <pf-v6-form-group>
                                <label slot="label">${_("Network name")}</label>
                                <pf-v6-text-input .value=${this.#ssidVal}
                                    @change=${(e: Event) => { this.#ssidVal = (e.target as any).value }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>
                            <pf-v6-form-group>
                                <label slot="label">${_("Security")}</label>
                                <select class="pf-v6-c-form-control"
                                    @change=${(e: Event) => { this.#security = (e.target as HTMLSelectElement).value }}>
                                    <option value="none" ?selected=${this.#security === "none"}>${_("None")}</option>
                                    <option value="wpa-psk" ?selected=${this.#security === "wpa-psk"}>${_("WPA/WPA2 Personal")}</option>
                                </select>
                            </pf-v6-form-group>`
                        : nothing}
                    ${(!this.#isHidden || this.#security !== "none")
                        ? html`
                            <pf-v6-form-group>
                                <label slot="label">${_("Password")}</label>
                                <input type="password" class="pf-v6-c-form-control"
                                    .value=${this.#password}
                                    ?autofocus=${!this.#isHidden}
                                    @input=${(e: Event) => { this.#password = (e.target as HTMLInputElement).value }}>
                            </pf-v6-form-group>`
                        : nothing}
                </pf-v6-form>
                <pf-v6-button slot="footer" variant="primary"
                    ?disabled=${this.#submitting}
                    @click=${() => this.#onConnect()}>
                    ${_("Connect")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link"
                    @click=${() => this.dialogs.close()}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'network-interface-page': NetworkInterfacePage;
        'wifi-connect-dialog': WiFiConnectDialog;
    }
}
