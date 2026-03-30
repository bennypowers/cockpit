/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import { dialogSave } from "./dialogs-common.ts";
import { modelContext } from './model-context.ts';
import { dialogsContext, type Dialogs } from 'dialogs.ts';
import { validate_ip, validate_ipv4, validate_ipv6 } from './utils.js';

import './wireguard.scss';

const _ = cockpit.gettext;

function addressesToString(settings: any) {
    const addresses = settings.ipv4.address_data.concat(settings.ipv6.address_data);
    return addresses.map((addr: any) => addr.address + "/" + addr.prefix).join(", ");
}

function stringToAddresses(str: string) {
    const ipv4: any[] = [];
    const ipv6: any[] = [];

    str.split(/[\s,]+/).forEach(strAddress => {
        const parts = strAddress.split("/");
        if (parts.length > 2)
            throw new Error(_("Addresses are not formatted correctly"));

        const [address, prefix] = parts;

        if (validate_ipv6(address)) {
            ipv6.push({ address, prefix: prefix ?? "128" });
        } else if (validate_ipv4(address)) {
            ipv4.push({ address, prefix: prefix ?? "32" });
        } else {
            throw cockpit.format(_("Invalid IP address '$0'"), address);
        }
    });

    return [ipv4, ipv6];
}

@customElement('network-wireguard-dialog')
export class WireGuardDialog extends LitElement {
    @property({ attribute: false }) accessor settings: any = null;
    @property({ attribute: false }) accessor connection: any = null;
    @property({ attribute: false }) accessor dev: any = null;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @consume({ context: modelContext, subscribe: true })
    accessor model: any;

    @state() accessor #iface = '';
    @state() accessor #isPrivKeyGenerated = true;
    @state() accessor #generatedPrivateKey = '';
    @state() accessor #pastedPrivateKey = '';
    @state() accessor #publicKey = '';
    @state() accessor #listenPort: any = 0;
    @state() accessor #addresses = '';
    @state() accessor #dialogError = '';
    @state() accessor #peers: any[] = [];

    override createRenderRoot() {
        return this;
    }

    override async connectedCallback() {
        super.connectedCallback();
        this.#iface = this.settings.connection.interface_name;
        this.#listenPort = this.settings.wireguard.listen_port;
        this.#addresses = addressesToString(this.settings);
        this.#peers = this.settings.wireguard.peers.map((peer: any) => ({
            ...peer,
            allowedIps: peer.allowedIps?.join(",") ?? ''
        }));

        try {
            await cockpit.script("command -v wg");
        } catch (e) {
            this.#dialogError = _("wireguard-tools package is not installed");
            return;
        }

        if (this.connection?.[" priv"]?.path) {
            const objpath = this.connection[" priv"].path;
            const [result] = await this.model.client.call(objpath, "org.freedesktop.NetworkManager.Settings.Connection", "GetSecrets", ["wireguard"]);
            this.#generatedPrivateKey = result.wireguard["private-key"].v;
        } else {
            await this.#generatePrivateKey();
        }
    }

    override async updated(changed: Map<string, unknown>) {
        if (changed.has('#isPrivKeyGenerated') || changed.has('#generatedPrivateKey') || changed.has('#pastedPrivateKey')) {
            // This won't trigger properly with private fields, so we use willUpdate below
        }
    }

    override async willUpdate(changed: Map<PropertyKey, unknown>) {
        // Recalculate public key when private key changes
        const privateKey = this.#isPrivKeyGenerated ? this.#generatedPrivateKey : this.#pastedPrivateKey;
        if (privateKey === "") {
            this.#publicKey = "";
            return;
        }
        try {
            const key = await cockpit.spawn(["wg", "pubkey"], { err: 'message' }).input(privateKey.trim());
            this.#publicKey = key.trim();
        } catch (e: any) {
            console.error("Failed to call wg pubkey:", e.message);
            this.#publicKey = '';
        }
    }

    async #generatePrivateKey() {
        try {
            const key = await cockpit.spawn(["wg", "genkey"]);
            this.#generatedPrivateKey = key.trim();
        } catch (e: any) {
            this.#dialogError = e.message;
        }
    }

    #validatePeer(peer: any, index: number) {
        const endpoint = peer.endpoint?.trim();
        if (endpoint) {
            const split = endpoint.split(":");
            const port = Number(split.at(-1));
            const address = split.slice(0, -1).join(":").replace(/^\[|]$/g, '');

            if (!validate_ip(address)) {
                throw cockpit.format(_("Peer #$0 has invalid endpoint. It must be specified as host:port, e.g. 1.2.3.4:51820, [2001:db8::1]:51820 or example.com:51820"), index + 1);
            }
            if (!Number.isInteger(port) || port < 0 || port > 65535) {
                throw cockpit.format(_("Peer #$0 has invalid endpoint port. Port must be a number."), index + 1);
            }
        }
        return ({ ...peer, allowedIps: peer.allowedIps.trim().split(',') });
    }

    #onSubmit() {
        const private_key = this.#isPrivKeyGenerated ? this.#generatedPrivateKey : this.#pastedPrivateKey;

        let ipv4_addr;
        let ipv6_addr;
        let peersArr;
        const listen_port = Number(this.#listenPort);
        try {
            [ipv4_addr, ipv6_addr] = stringToAddresses(this.#addresses);
            if (isNaN(listen_port))
                throw new Error(_("Listen port must be a number"));
            peersArr = this.#peers.map((peer, index) => this.#validatePeer(peer, index));
        } catch (e: any) {
            this.#dialogError = typeof e === 'string' ? e : e.message;
            return;
        }

        function createAddressesObj(ipv4: any[], ipv6: any[]) {
            const addresses: any = {};
            if (ipv4.length > 0) {
                addresses.ipv4 = { address_data: ipv4, method: "manual", dns: [], dns_search: [] };
            } else {
                addresses.ipv4 = { method: "disabled" };
            }
            if (ipv6.length > 0) {
                addresses.ipv6 = { address_data: ipv6, addr_gen_mode: 1, method: "manual", dns: [], dns_search: [] };
            } else {
                addresses.ipv6 = { method: "disabled" };
            }
            return addresses;
        }

        const createSettingsObj = () => ({
            ...this.settings,
            connection: {
                ...this.settings.connection,
                id: `con-${this.#iface}`,
                interface_name: this.#iface,
                type: 'wireguard'
            },
            wireguard: {
                private_key,
                listen_port,
                peers: peersArr,
            },
            ...createAddressesObj(ipv4_addr, ipv6_addr),
        });

        dialogSave({
            connection: this.connection,
            dev: this.dev,
            model: this.model,
            settings: createSettingsObj(),
            onClose: () => this.dialogs.close(),
            setDialogError: (e: string) => { this.#dialogError = e },
        });
    }

    override render() {
        const idPrefix = "network-wireguard-settings";

        return html`
            <network-modal
                title=${!this.connection ? _("Add WireGuard VPN") : _("Edit WireGuard VPN")}
                .dialogError=${this.#dialogError}
                idPrefix=${idPrefix}
                ?submitDisabled=${!this.#iface || !this.#addresses || !this.#generatedPrivateKey}
                ?isCreateDialog=${!this.connection}
                @submit=${() => this.#onSubmit()}>
                <network-name-input idPrefix=${idPrefix}
                    .iface=${this.#iface}
                    @name-change=${(e: CustomEvent) => { this.#iface = e.detail }}></network-name-input>
                <pf-v6-form-group>
                    <label slot="label">${_("Private key")}</label>
                    <div>
                        <input type="radio" name="private-key" id=${idPrefix + '-generated-key'}
                            ?checked=${this.#isPrivKeyGenerated}
                            @change=${() => { this.#isPrivKeyGenerated = true }}>
                        <label for=${idPrefix + '-generated-key'}>${_("Generated")}</label>
                        <input type="radio" name="private-key" id=${idPrefix + '-paste-key'}
                            ?checked=${!this.#isPrivKeyGenerated}
                            @change=${() => { this.#isPrivKeyGenerated = false }}>
                        <label for=${idPrefix + '-paste-key'}>${_("Paste existing key")}</label>
                    </div>
                    ${this.#isPrivKeyGenerated
                        ? html`
                            <div class="pf-v6-l-flex pf-v6-u-pt-sm" style="gap: var(--pf-v6-global--spacer--sm);">
                                <div class="pf-v6-l-flex__item pf-m-grow">
                                    <code id=${idPrefix + '-private-key-input'} class="pf-v6-u-font-family-monospace">${this.#generatedPrivateKey}</code>
                                </div>
                                ${this.connection
                                    ? html`<div class="pf-v6-l-flex__item">
                                        <pf-v6-button variant="secondary" @click=${() => this.#generatePrivateKey()}>${_("Regenerate")}</pf-v6-button>
                                    </div>`
                                    : nothing}
                            </div>`
                        : html`
                            <pf-v6-text-input id=${idPrefix + '-private-key-input'}
                                class="pf-v6-u-font-family-monospace pf-v6-u-pt-sm"
                                .value=${this.#pastedPrivateKey}
                                ?disabled=${this.#isPrivKeyGenerated}
                                @change=${(e: Event) => { this.#pastedPrivateKey = (e.target as any).value }}>
                            </pf-v6-text-input>`}
                </pf-v6-form-group>
                <pf-v6-form-group>
                    <label slot="label">${_("Public key")}</label>
                    ${(this.#isPrivKeyGenerated || this.#publicKey)
                        ? html`<code id=${idPrefix + '-public-key'} class="pf-v6-u-font-family-monospace">${this.#publicKey}</code>`
                        : html`<p class="placeholder-text">${_("Public key will be generated when a valid private key is entered")}</p>`}
                </pf-v6-form-group>
                <pf-v6-form-group>
                    <label slot="label" for=${idPrefix + '-listen-port-input'}>${_("Listen port")}</label>
                    <div class="pf-v6-l-flex">
                        <pf-v6-text-input id=${idPrefix + '-listen-port-input'}
                            class="wg-listen-port"
                            .value=${String(this.#listenPort)}
                            @change=${(e: Event) => { this.#listenPort = (e.target as any).value }}>
                        </pf-v6-text-input>
                        ${!parseInt(this.#listenPort)
                            ? html`<span class="pf-v6-c-helper-text__item-text">${_("Will be set to \"Automatic\"")}</span>`
                            : nothing}
                    </div>
                </pf-v6-form-group>
                <pf-v6-form-group>
                    <label slot="label" for=${idPrefix + '-addresses-input'}>${_("IP addresses")}</label>
                    <pf-v6-text-input id=${idPrefix + '-addresses-input'}
                        .value=${this.#addresses}
                        placeholder="Example, 10.0.0.1/24, 2001:db8:cafe::1/64"
                        @change=${(e: Event) => { this.#addresses = (e.target as any).value }}>
                    </pf-v6-text-input>
                    <span class="pf-v6-c-helper-text__item-text">${_("Multiple addresses can be specified using commas or spaces as delimiters.")}</span>
                </pf-v6-form-group>
                <pf-v6-form-field-group>
                    <span slot="header">
                        <span>${_("Peers")}</span>
                    </span>
                    <pf-v6-button slot="header-actions" variant="secondary"
                        @click=${() => { this.#peers = [...this.#peers, { publicKey: '', endpoint: '', allowedIps: '' }] }}>
                        ${_("Add peer")}
                    </pf-v6-button>
                    ${this.#peers.length !== 0
                        ? this.#peers.map((peer, i) => html`
                            <div class="pf-v6-l-grid pf-m-gutter" id=${idPrefix + '-peer-' + i}>
                                <pf-v6-form-group class="pf-m-6-col-on-md">
                                    <label slot="label" for=${idPrefix + '-publickey-peer-' + i}>${_("Public key")}</label>
                                    <pf-v6-text-input id=${idPrefix + '-publickey-peer-' + i}
                                        .value=${peer.publicKey}
                                        @change=${(e: Event) => {
                                            this.#peers = this.#peers.map((p, index) =>
                                                i === index ? { ...p, publicKey: (e.target as any).value } : p);
                                        }}>
                                    </pf-v6-text-input>
                                </pf-v6-form-group>
                                <pf-v6-form-group class="pf-m-3-col-on-md">
                                    <label slot="label" for=${idPrefix + '-endpoint-peer-' + i}>${_("Endpoint")}</label>
                                    <pf-v6-text-input id=${idPrefix + '-endpoint-peer-' + i}
                                        .value=${peer.endpoint}
                                        @change=${(e: Event) => {
                                            this.#peers = this.#peers.map((p, index) =>
                                                i === index ? { ...p, endpoint: (e.target as any).value } : p);
                                        }}>
                                    </pf-v6-text-input>
                                </pf-v6-form-group>
                                <pf-v6-form-group class="pf-m-3-col-on-md">
                                    <label slot="label" for=${idPrefix + '-allowedips-peer-' + i}>${_("Allowed IPs")}</label>
                                    <pf-v6-text-input id=${idPrefix + '-allowedips-peer-' + i}
                                        .value=${peer.allowedIps}
                                        @change=${(e: Event) => {
                                            this.#peers = this.#peers.map((p, index) =>
                                                i === index ? { ...p, allowedIps: (e.target as any).value } : p);
                                        }}>
                                    </pf-v6-text-input>
                                </pf-v6-form-group>
                                <pf-v6-form-group class="pf-m-1-col-on-md remove-button-group">
                                    <pf-v6-button variant="plain" size="sm"
                                        id=${idPrefix + '-btn-close-peer-' + i}
                                        @click=${() => { this.#peers = this.#peers.filter((_, index) => i !== index) }}>
                                        <pf-v6-icon icon="trash" set="fas"></pf-v6-icon>
                                    </pf-v6-button>
                                </pf-v6-form-group>
                            </div>`)
                        : html`<div class="pf-v6-c-empty-state"><div class="pf-v6-c-empty-state__body">${_("No peers added.")}</div></div>`}
                </pf-v6-form-field-group>
            </network-modal>`;
    }
}

export function getWireGuardGhostSettings({ newIfaceName }: { newIfaceName: string }) {
    return {
        connection: {
            id: `con-${newIfaceName}`,
            interface_name: newIfaceName
        },
        wireguard: {
            listen_port: 0,
            private_key: "",
            peers: []
        },
        ipv4: { address_data: [] },
        ipv6: { address_data: [] },
    };
}

declare global {
    interface HTMLElementTagNameMap {
        'network-wireguard-dialog': WireGuardDialog;
    }
}
