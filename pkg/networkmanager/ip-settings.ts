/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import * as ipaddr from "ipaddr.js";
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import { dialogSave } from './dialogs-common.ts';
import { modelContext } from './model-context.ts';
import { dialogsContext, type Dialogs } from "dialogs.ts";
import { ip_first_usable_address, ip_network_address, validate_ip, ip_prefix_from_text, ip4_prefix_from_text } from './utils.js';

const _ = cockpit.gettext;

const ip_method_choices = [
    { choice: 'auto', title: _("Automatic") },
    { choice: 'dhcp', title: _("Automatic (DHCP only)") },
    { choice: 'link-local', title: _("Link local") },
    { choice: 'manual', title: _("Manual") },
    { choice: 'ignore', title: _("Ignore") },
    { choice: 'shared', title: _("Shared") },
    { choice: 'disabled', title: _("Disabled") }
];

const supported_ipv4_methods = ['auto', 'link-local', 'manual', 'shared', 'disabled'];
const wg_supported_ipv4_methods = ['manual', 'disabled'];
const wg_supported_ipv6_methods = ['link-local', 'manual', 'ignored', 'disabled'];

export function get_ip_method_choices(topic: string, device_type?: string) {
    if (topic === 'ipv4') {
        if (device_type === 'wireguard')
            return ip_method_choices.filter(item => wg_supported_ipv4_methods.includes(item.choice));
        return ip_method_choices.filter(item => supported_ipv4_methods.includes(item.choice));
    }

    if (device_type === 'wireguard')
        return ip_method_choices.filter(item => wg_supported_ipv6_methods.includes(item.choice));

    return ip_method_choices;
}

@customElement('network-ip-settings-dialog')
export class IpSettingsDialog extends LitElement {
    @property() accessor topic = 'ipv4';
    @property({ attribute: false }) accessor connection: any = null;
    @property({ attribute: false }) accessor dev: any = null;
    @property({ attribute: false }) accessor settings: any = null;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @consume({ context: modelContext, subscribe: true })
    accessor model: any;

    @state() accessor #addresses: any[] = [];
    @state() accessor #defaultGateway = '';
    @state() accessor #gatewaySetExplicitly = false;
    @state() accessor #dialogError: string | undefined = undefined;
    @state() accessor #dns: string[] = [];
    @state() accessor #dnsSearch: string[] = [];
    @state() accessor #ignoreAutoDns = false;
    @state() accessor #ignoreAutoRoutes = false;
    @state() accessor #method = 'auto';
    @state() accessor #routes: any[] = [];

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        const params = this.settings[this.topic];
        this.#addresses = params.address_data;
        this.#defaultGateway = params.gateway;
        this.#dns = params.dns_data || [];
        this.#dnsSearch = params.dns_search || [];
        this.#ignoreAutoDns = params.ignore_auto_dns;
        this.#ignoreAutoRoutes = params.ignore_auto_routes;
        this.#method = params.method;
        this.#routes = params.route_data;
    }

    override willUpdate(changed: Map<PropertyKey, unknown>) {
        // The manual method needs at least one address
        if (this.#method == 'manual' && this.#addresses.length == 0)
            this.#addresses = [{ address: "", prefix: "" }];

        const isOff = (this.#method == "disabled" || this.#method == "ignore");
        const canHaveExtra = !(this.#method == "link-local" || this.#method == "shared" || isOff);

        if (!canHaveExtra) {
            this.#addresses = [];
            this.#dns = [];
            this.#dnsSearch = [];
        }

        if (isOff)
            this.#routes = [];
    }

    #onSubmit() {
        const createSettingsObj = () => ({
            ...this.settings,
            [this.topic]: {
                ...this.settings[this.topic],
                method: this.#method,
                address_data: this.#addresses,
                gateway: this.#defaultGateway,
                dns_data: this.#dns,
                dns_search: this.#dnsSearch,
                route_data: this.#routes,
                ignore_auto_dns: this.#ignoreAutoDns,
                ignore_auto_routes: this.#ignoreAutoRoutes,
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

    #ipDefaultPrefix(address: any) {
        if (address.kind() === "ipv6") return "64";
        const octets = address.octets;
        if (octets[0] >= 0 && octets[0] <= 127) return "8";
        else if (octets[0] >= 128 && octets[0] <= 191) return "16";
        else if (octets[0] >= 192 && octets[0] <= 223) return "24";
        return "";
    }

    #addressHelper(address_str: string, prefix_str: string, i: number, prefixField: boolean) {
        const config = { address: address_str, prefix: prefix_str };

        if (!validate_ip(address_str)) return config;

        const address = ipaddr.parse(address_str);
        if (address.kind() !== this.topic) return config;

        if (prefix_str === "" && !prefixField)
            config.prefix = this.#ipDefaultPrefix(address);

        let numericPrefix;
        try {
            numericPrefix = (address.kind() === "ipv4") ? ip4_prefix_from_text(config.prefix) : ip_prefix_from_text(config.prefix);
        } catch (_e) {
            return config;
        }

        const maxPrefix = (address.kind() === "ipv4") ? 30 : 126;

        if (i === 0 && numericPrefix < maxPrefix && !this.#gatewaySetExplicitly) {
            const netAddr = ip_network_address(address, numericPrefix);
            const firstAddr = ip_first_usable_address(address, numericPrefix);
            const addrCompactStr = address.toString();

            if (firstAddr !== null && addrCompactStr !== firstAddr &&
                netAddr !== null && netAddr !== addrCompactStr) {
                this.#defaultGateway = firstAddr;
            } else {
                this.#defaultGateway = "";
            }
        } else if (!this.#gatewaySetExplicitly) {
            this.#defaultGateway = "";
        }

        return config;
    }

    #removeAddress(i: number) {
        if (this.#addresses.length === 1) {
            this.#defaultGateway = "";
            this.#gatewaySetExplicitly = false;
        }
        this.#addresses = this.#addresses.filter((_, index) => index !== i);
    }

    override render() {
        const idPrefix = "network-ip-settings";
        const isOff = (this.#method == "disabled" || this.#method == "ignore");
        const canHaveExtra = !(this.#method == "link-local" || this.#method == "shared" || isOff);
        const canAuto = (this.#method == "auto" || this.#method == "dhcp");
        const prefixText = (this.topic == "ipv4") ? _("Prefix length or netmask") : _("Prefix length");
        const deviceType = this.dev?.DeviceType ?? this.connection?.Settings.connection.type;

        return html`
            <network-modal .dialogError=${this.#dialogError || ''}
                idPrefix=${idPrefix}
                title=${this.topic == "ipv4" ? _("IPv4 settings") : _("IPv6 settings")}
                ?isFormHorizontal=${false}
                @submit=${() => this.#onSubmit()}>

                <!-- Addresses section -->
                <pf-v6-form-field-group>
                    <span slot="header">${_("Addresses")}</span>
                    <div slot="header-actions" class="pf-v6-l-flex">
                        <select class="network-ip-settings-method pf-v6-c-form-control"
                            id=${idPrefix + "-select-method"}
                            aria-label=${_("Select method")}
                            @change=${(e: Event) => { this.#method = (e.target as HTMLSelectElement).value }}>
                            ${get_ip_method_choices(this.topic, deviceType).map(choice => html`
                                <option value=${choice.choice} ?selected=${choice.choice === this.#method}>${choice.title}</option>
                            `)}
                        </select>
                        <span title=${_("Add address")}>
                            <pf-v6-button variant="secondary"
                                ?disabled=${!canHaveExtra}
                                id=${idPrefix + "-address-add"}
                                aria-label=${_("Add address")}
                                @click=${() => { this.#addresses = [...this.#addresses, { address: "", prefix: "" }] }}>
                                <pf-v6-icon icon="plus" set="fas"></pf-v6-icon>
                            </pf-v6-button>
                        </span>
                    </div>
                    <div class="pf-v6-l-grid pf-m-gutter">
                        ${this.#addresses.map((address, i) => html`
                            <pf-v6-form-group class="pf-m-6-col-on-sm">
                                <label slot="label" for=${idPrefix + "-address-" + i}>${_("Address")}</label>
                                <pf-v6-text-input id=${idPrefix + "-address-" + i}
                                    .value=${address.address}
                                    @change=${(e: Event) => {
                                        const val = (e.target as any).value;
                                        this.#addresses = this.#addresses.map((item, index) =>
                                            i === index ? this.#addressHelper(val, item.prefix, i, false) : item);
                                    }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>
                            <pf-v6-form-group class="pf-m-6-col-on-sm">
                                <label slot="label" for=${idPrefix + "-netmask-" + i}>${prefixText}</label>
                                <pf-v6-text-input id=${idPrefix + "-netmask-" + i}
                                    .value=${address.prefix}
                                    @change=${(e: Event) => {
                                        const val = (e.target as any).value;
                                        this.#addresses = this.#addresses.map((item, index) =>
                                            i === index ? this.#addressHelper(item.address, val, i, true) : item);
                                    }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>
                            <pf-v6-form-group class="pf-m-1-col-on-sm remove-button-group">
                                <pf-v6-button variant="plain"
                                    ?disabled=${this.#method == 'manual' && i == 0}
                                    aria-label=${_("Remove item")}
                                    @click=${() => this.#removeAddress(i)}>
                                    <pf-v6-icon icon="trash" set="fas"></pf-v6-icon>
                                </pf-v6-button>
                            </pf-v6-form-group>
                        `)}
                        ${this.#addresses.length > 0
                            ? html`
                                <pf-v6-form-group>
                                    <label slot="label" for=${idPrefix + "-gateway"}>${_("Gateway")}</label>
                                    <pf-v6-text-input id=${idPrefix + "-gateway"}
                                        .value=${this.#defaultGateway || ''}
                                        @change=${(e: Event) => {
                                            this.#defaultGateway = (e.target as any).value;
                                            this.#gatewaySetExplicitly = true;
                                        }}>
                                    </pf-v6-text-input>
                                </pf-v6-form-group>`
                            : nothing}
                    </div>
                </pf-v6-form-field-group>

                <!-- DNS section -->
                <pf-v6-form-field-group>
                    <span slot="header">${_("DNS")}</span>
                    <div slot="header-actions" class="pf-v6-l-flex" style="align-items: center;">
                        <pf-v6-switch
                            ?checked=${!this.#ignoreAutoDns}
                            ?disabled=${!canAuto}
                            label=${_("Automatic")}
                            @change=${(e: Event) => { this.#ignoreAutoDns = !(e.target as any).checked }}>
                        </pf-v6-switch>
                        <span title=${_("Add DNS server")}>
                            <pf-v6-button variant="secondary"
                                ?disabled=${!canHaveExtra}
                                id=${idPrefix + "-dns-add"}
                                aria-label=${_("Add DNS server")}
                                @click=${() => { this.#dns = [...this.#dns, ""] }}>
                                <pf-v6-icon icon="plus" set="fas"></pf-v6-icon>
                            </pf-v6-button>
                        </span>
                    </div>
                    ${this.#dns.map((server, i) => html`
                        <div class="pf-v6-l-grid pf-m-gutter">
                            <pf-v6-form-group>
                                <label slot="label" for=${idPrefix + "-dns-server-" + i}>${_("Server")}</label>
                                <pf-v6-text-input id=${idPrefix + "-dns-server-" + i}
                                    .value=${server}
                                    @change=${(e: Event) => {
                                        this.#dns = this.#dns.map((item, index) =>
                                            i === index ? (e.target as any).value : item);
                                    }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>
                            <pf-v6-form-group class="pf-m-1-col-on-sm remove-button-group">
                                <pf-v6-button variant="plain" size="sm"
                                    aria-label=${_("Remove item")}
                                    @click=${() => { this.#dns = this.#dns.filter((_, index) => index !== i) }}>
                                    <pf-v6-icon icon="trash" set="fas"></pf-v6-icon>
                                </pf-v6-button>
                            </pf-v6-form-group>
                        </div>
                    `)}
                </pf-v6-form-field-group>

                <!-- DNS search domains -->
                <pf-v6-form-field-group>
                    <span slot="header">${_("DNS search domains")}</span>
                    <div slot="header-actions" class="pf-v6-l-flex" style="align-items: center;">
                        <pf-v6-switch
                            ?checked=${!this.#ignoreAutoDns}
                            ?disabled=${!canAuto}
                            label=${_("Automatic")}
                            @change=${(e: Event) => { this.#ignoreAutoDns = !(e.target as any).checked }}>
                        </pf-v6-switch>
                        <span title=${_("Add search domain")}>
                            <pf-v6-button variant="secondary"
                                ?disabled=${!canHaveExtra}
                                id=${idPrefix + "-dns-search-add"}
                                aria-label=${_("Add search domain")}
                                @click=${() => { this.#dnsSearch = [...this.#dnsSearch, ""] }}>
                                <pf-v6-icon icon="plus" set="fas"></pf-v6-icon>
                            </pf-v6-button>
                        </span>
                    </div>
                    ${this.#dnsSearch.map((domain, i) => html`
                        <div class="pf-v6-l-grid pf-m-gutter">
                            <pf-v6-form-group>
                                <label slot="label" for=${idPrefix + "-search-domain-" + i}>${_("Search domain")}</label>
                                <pf-v6-text-input id=${idPrefix + "-search-domain-" + i}
                                    .value=${domain}
                                    @change=${(e: Event) => {
                                        this.#dnsSearch = this.#dnsSearch.map((item, index) =>
                                            i === index ? (e.target as any).value : item);
                                    }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>
                            <pf-v6-form-group class="pf-m-1-col-on-sm remove-button-group">
                                <pf-v6-button variant="plain" size="sm"
                                    aria-label=${_("Remove item")}
                                    @click=${() => { this.#dnsSearch = this.#dnsSearch.filter((_, index) => index !== i) }}>
                                    <pf-v6-icon icon="trash" set="fas"></pf-v6-icon>
                                </pf-v6-button>
                            </pf-v6-form-group>
                        </div>
                    `)}
                </pf-v6-form-field-group>

                <!-- Routes -->
                <pf-v6-form-field-group>
                    <span slot="header">${_("Routes")}</span>
                    <div slot="header-actions" class="pf-v6-l-flex" style="align-items: center;">
                        <pf-v6-switch
                            ?checked=${!this.#ignoreAutoRoutes}
                            ?disabled=${!canAuto}
                            label=${_("Automatic")}
                            @change=${(e: Event) => { this.#ignoreAutoRoutes = !(e.target as any).checked }}>
                        </pf-v6-switch>
                        <span title=${_("Add route")}>
                            <pf-v6-button variant="secondary"
                                ?disabled=${isOff}
                                id=${idPrefix + "-route-add"}
                                aria-label=${_("Add route")}
                                @click=${() => { this.#routes = [...this.#routes, { dest: "", prefix: "", next_hop: "", metric: "" }] }}>
                                <pf-v6-icon icon="plus" set="fas"></pf-v6-icon>
                            </pf-v6-button>
                        </span>
                    </div>
                    ${this.#routes.map((route, i) => html`
                        <div class="pf-v6-l-grid pf-m-gutter">
                            <pf-v6-form-group class="pf-m-3-col-on-sm">
                                <label slot="label" for=${idPrefix + "-route-address-" + i}>${_("Address")}</label>
                                <pf-v6-text-input id=${idPrefix + "-route-address-" + i}
                                    .value=${route.dest}
                                    @change=${(e: Event) => {
                                        this.#routes = this.#routes.map((item, index) =>
                                            i === index ? { ...item, dest: (e.target as any).value } : item);
                                    }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>
                            <pf-v6-form-group class="pf-m-4-col-on-sm">
                                <label slot="label" for=${idPrefix + "-route-netmask-" + i}>${prefixText}</label>
                                <pf-v6-text-input id=${idPrefix + "-route-netmask-" + i}
                                    .value=${route.prefix}
                                    @change=${(e: Event) => {
                                        this.#routes = this.#routes.map((item, index) =>
                                            i === index ? { ...item, prefix: (e.target as any).value } : item);
                                    }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>
                            <pf-v6-form-group class="pf-m-3-col-on-sm">
                                <label slot="label" for=${idPrefix + "-route-gateway-" + i}>${_("Gateway")}</label>
                                <pf-v6-text-input id=${idPrefix + "-route-gateway-" + i}
                                    .value=${route.next_hop}
                                    @change=${(e: Event) => {
                                        this.#routes = this.#routes.map((item, index) =>
                                            i === index ? { ...item, next_hop: (e.target as any).value } : item);
                                    }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>
                            <pf-v6-form-group class="pf-m-2-col-on-sm">
                                <label slot="label" for=${idPrefix + "-route-metric-" + i}>${_("Metric")}</label>
                                <pf-v6-text-input id=${idPrefix + "-route-metric-" + i}
                                    .value=${route.metric}
                                    @change=${(e: Event) => {
                                        this.#routes = this.#routes.map((item, index) =>
                                            i === index ? { ...item, metric: (e.target as any).value } : item);
                                    }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>
                            <pf-v6-form-group class="pf-m-1-col-on-sm remove-button-group">
                                <pf-v6-button variant="plain" size="sm"
                                    aria-label=${_("Remove item")}
                                    @click=${() => { this.#routes = this.#routes.filter((_, index) => index !== i) }}>
                                    <pf-v6-icon icon="trash" set="fas"></pf-v6-icon>
                                </pf-v6-button>
                            </pf-v6-form-group>
                        </div>
                    `)}
                </pf-v6-form-field-group>
            </network-modal>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'network-ip-settings-dialog': IpSettingsDialog;
    }
}
