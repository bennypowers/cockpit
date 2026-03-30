/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";

import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import {
    get_init_superuser_for_options, split_connection_string, generate_connection_string
} from "./machines/machines";

const _ = cockpit.gettext;

// --- Pure JS functions (unchanged from React version) ---

export const HostModalState = () => {
    function set_props(props: any, callback: any) {
        self.modal_properties = props;
        self.modal_callback = callback;
        self.dispatchEvent("changed");
    }

    function close_modal() {
        set_props(null, null);
    }

    function show_modal(properties: any) {
        return new Promise((resolve, _reject) => {
            set_props(properties, (result: any) => { resolve(result); return Promise.resolve() });
        });
    }

    const self: any = {
        state: null,
        show_modal,
        close_modal,
    };

    return cockpit.event_target(self);
};

function jump_to_new_connection_string(shell_state: any, connection_string: string) {
    const addr = split_connection_string(connection_string).address;
    shell_state.loader.connect(addr);
    shell_state.jump({ host: addr });
}

export async function add_host(state: any, shell_state: any) {
    const connection_string = await state.show_modal({ });
    if (connection_string)
        jump_to_new_connection_string(shell_state, connection_string);
}

export async function edit_host(state: any, shell_state: any, machine: any) {
    const { current_machine } = shell_state;
    const connection_string = await state.show_modal({ address: machine.address });
    if (connection_string) {
        const addr = split_connection_string(connection_string).address;
        if (machine == current_machine && addr != machine.address)
            jump_to_new_connection_string(shell_state, connection_string);
    }
}

export async function connect_host(state: any, shell_state: any, machine: any) {
    if (machine.connection_string == "localhost" ||
        machine.state == "connected" ||
        machine.state == "connecting") {
        shell_state.loader.connect(machine.address);
        return machine.connection_string;
    }

    let connection_string = null;

    if (machine.problem && codes[machine.problem]) {
        connection_string = await state.show_modal({
            address: machine.address,
            template: codes[machine.problem],
        });
    } else if (!window.sessionStorage.getItem("connection-warning-shown")) {
        connection_string = await state.show_modal({
            address: machine.address,
            template: "connect"
        });
    } else {
        try {
            await try2Connect(shell_state.machines, machine.connection_string);
            connection_string = machine.connection_string;
        } catch (err: any) {
            connection_string = await state.show_modal({
                address: machine.address,
                template: codes[err.problem] || "change-port",
                error_options: err,
            });
        }
    }

    if (connection_string) {
        const parts = split_connection_string(connection_string);
        shell_state.loader.connect(parts.address);
        shell_state.update();
    }

    return connection_string;
}

export const codes: Record<string, string> = {
    danger: "connect",
    "no-cockpit": "not-supported",
    "not-supported": "not-supported",
    "protocol-error": "not-supported",
    "authentication-not-supported": "change-auth",
    "authentication-failed": "change-auth",
    "no-forwarding": "change-auth",
    "unknown-hostkey": "unknown-hostkey",
    "invalid-hostkey": "invalid-hostkey",
    "not-found": "add-machine",
    "unknown-host": "unknown-host"
};

function full_address(machines_ins: any, address: string) {
    const machine = machines_ins.lookup(address);
    if (machine && machine.address !== "localhost")
        return machine.connection_string;
    return address;
}

function try2Connect(machines_ins: any, address: string, options?: any) {
    return new Promise<void>((resolve, reject) => {
        const conn_options = { ...options, payload: "echo", host: address };
        conn_options["init-superuser"] = get_init_superuser_for_options(conn_options);

        const machine = machines_ins.lookup(address);
        if (machine && machine.host_key && !machine.on_disk) {
            conn_options['temp-session'] = false;
            conn_options.session = 'shared';
            conn_options['host-key'] = machine.host_key;
        }

        const client = cockpit.channel(conn_options);
        client.send("x");
        client.addEventListener("message", () => {
            resolve();
            client.close();
        });
        client.addEventListener("close", (_event: any, options: any) => {
            reject(options);
        });
    });
}

// --- Lit Components ---

@customElement('cockpit-host-modal')
export class HostModal extends LitElement {
    @property({ attribute: false }) accessor state: any;
    @property({ attribute: false }) accessor machines: any;

    override createRenderRoot() {
        return this;
    }

    override render() {
        if (!this.state?.modal_properties)
            return nothing;

        return html`
            <cockpit-host-modal-inner
                .machinesIns=${this.machines}
                .address=${this.state.modal_properties.address || ''}
                .template=${this.state.modal_properties.template || 'add-machine'}
                .errorOptions=${this.state.modal_properties.error_options || null}
                .callerCallback=${this.state.modal_callback}
                @close=${() => this.state.close_modal()}
                @cancelled=${() => this.state.modal_callback(null)}>
            </cockpit-host-modal-inner>`;
    }
}

@customElement('cockpit-host-modal-inner')
export class HostModalInner extends LitElement {
    @property({ attribute: false }) accessor machinesIns: any;
    @property() accessor address = '';
    @property() accessor template = 'add-machine';
    @property({ attribute: false }) accessor errorOptions: any = null;
    @property({ attribute: false }) accessor callerCallback: any = null;

    @state() accessor #currentTemplate = '';
    @state() accessor #address = '';
    @state() accessor #dialogError = '';
    @state() accessor #errorOpts: any = null;
    @state() accessor #inProgress = false;

    #promiseCallback: (() => Promise<void>) | null = null;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#currentTemplate = this.template;
        this.#address = full_address(this.machinesIns, this.address);
        this.#errorOpts = this.errorOptions;

        // For host key templates, probe for the key if not already provided
        if ((this.template === "unknown-hostkey" || this.template === "unknown-host" ||
             this.template === "invalid-hostkey") &&
            (!this.errorOptions || !this.errorOptions["host-key"])) {
            const options: any = {};
            let match_problem = this.template;
            if (this.template === "unknown-host") {
                options.session = "private";
                match_problem = "unknown-hostkey";
            }
            try2Connect(this.machinesIns, this.#address, options)
                .then(() => this.#complete())
                .catch((ex: any) => {
                    if (ex.problem !== match_problem)
                        this.#setError(ex);
                    else
                        this.#errorOpts = ex;
                });
        }

        // For change-auth, probe for supported methods if not provided
        if (this.template === "change-auth" &&
            (!this.errorOptions || this.errorOptions["auth-method-results"] === null)) {
            try2Connect(this.machinesIns, this.#address)
                .then(() => this.#complete())
                .catch((ex: any) => {
                    this.#errorOpts = ex;
                });
        }
    }

    #close() {
        this.dispatchEvent(new Event('close'));
    }

    #cancel() {
        this.dispatchEvent(new Event('cancelled'));
        this.#close();
    }

    #addressOrLabel() {
        const machine = this.machinesIns.lookup(this.#address);
        let host = split_connection_string(this.#address).address;
        if (machine && machine.label) host = machine.label;
        return host;
    }

    #setError(error: any, keep_message?: boolean) {
        if (error === null) {
            this.#dialogError = '';
            return;
        }
        let template = null;
        if (error.problem && error.command === "close")
            template = codes[error.problem];
        if (template && this.#currentTemplate !== template) {
            this.#currentTemplate = template;
            this.#errorOpts = error;
            this.#dialogError = keep_message ? cockpit.message(error) : '';
        } else {
            this.#errorOpts = error;
            this.#dialogError = cockpit.message(error);
        }
    }

    #complete() {
        if (this.#promiseCallback)
            this.#promiseCallback().then(() => this.#close());
        else
            this.#close();
    }

    async #run(promise: Promise<any>, failure_callback?: (ex: any) => void) {
        try {
            await promise;
            if (this.#promiseCallback) await this.#promiseCallback();
            if (this.callerCallback) await this.callerCallback(this.#address);
            this.#close();
        } catch (ex: any) {
            if (failure_callback)
                failure_callback(ex);
            else
                this.#setError(ex);
        }
    }

    override render() {
        const host = this.#addressOrLabel();
        const tmpl = this.#currentTemplate;

        if (tmpl === "not-supported") {
            return html`
                <pf-v6-modal open position="top" variant="medium" id="hosts_setup_server_dialog"
                             @close=${() => this.#cancel()}>
                    <span slot="header">${_("Cockpit is not installed")}</span>
                    ${this.#dialogError ? html`<pf-v6-alert variant="danger">${this.#dialogError}</pf-v6-alert>` : nothing}
                    <p>${cockpit.format(_("A compatible version of Cockpit is not installed on $0."), this.#address)}</p>
                    <pf-v6-button slot="footer" variant="secondary" @click=${() => this.#cancel()}>
                        ${_("Close")}
                    </pf-v6-button>
                </pf-v6-modal>`;
        }

        if (tmpl === "connect") {
            return html`
                <pf-v6-modal open position="top" variant="small" id="hosts_connect_server_dialog"
                             @close=${() => this.#cancel()}>
                    <span slot="header">${cockpit.format(_("Connect to $0?"), host)}</span>
                    ${this.#dialogError ? html`<pf-v6-alert variant="danger">${this.#dialogError}</pf-v6-alert>` : nothing}
                    <p>${_("Connected hosts can fully control each other. This includes running programs that could harm your system or steal data. Only connect to trusted machines.")}</p>
                    <p><a href="https://cockpit-project.org/guide/latest/multi-host.html" target="blank" rel="noopener noreferrer">
                        <pf-v6-icon icon="external-link-alt" set="fas"></pf-v6-icon> ${_("Read more")}
                    </a></p>
                    <small slot="footer">${_("You will be reminded once per session.")}</small>
                    <pf-v6-button slot="footer" variant="warning" ?loading=${this.#inProgress}
                        @click=${() => {
                            window.sessionStorage.setItem("connection-warning-shown", "true");
                            this.#inProgress = true;
                            this.#run(try2Connect(this.machinesIns, this.#address), (ex: any) => {
                                this.#inProgress = false;
                                if (ex.problem === "no-host") {
                                    ex.problem = "not-found";
                                }
                                this.#setError(ex);
                            });
                        }}>
                        ${_("Connect")}
                    </pf-v6-button>
                    <pf-v6-button slot="footer" variant="link" @click=${() => this.#cancel()}>
                        ${_("Cancel")}
                    </pf-v6-button>
                </pf-v6-modal>`;
        }

        if (tmpl === "add-machine") {
            return html`
                <cockpit-add-machine-dialog
                    .machinesIns=${this.machinesIns}
                    .fullAddress=${this.#address}
                    .oldAddress=${full_address(this.machinesIns, this.address)}
                    .dialogError=${this.#dialogError}
                    @close=${() => this.#cancel()}
                    @set-address=${(e: CustomEvent) => { this.#address = e.detail }}
                    @set-error=${(e: CustomEvent) => this.#setError(e.detail)}
                    @set-goal=${(e: CustomEvent) => { this.#promiseCallback = e.detail }}
                    @run=${(e: CustomEvent) => this.#run(e.detail.promise, e.detail.failure)}>
                </cockpit-add-machine-dialog>`;
        }

        if (tmpl === "change-port") {
            return html`
                <pf-v6-modal open position="top" variant="medium" id="hosts_setup_server_dialog"
                             @close=${() => this.#cancel()}>
                    <span slot="header">${cockpit.format(_("Could not contact $0"), this.#address)}</span>
                    <div class="pf-v6-l-stack pf-m-gutter">
                        ${this.#dialogError ? html`<pf-v6-alert variant="danger">${this.#dialogError}</pf-v6-alert>` : nothing}
                        <p>${cockpit.format(_("Unable to contact $0."), this.#address)} ${_("Is sshd running on a different port?")}</p>
                        <pf-v6-form horizontal @submit=${(e: Event) => { e.preventDefault(); this.#changePort() }}>
                            <pf-v6-form-group label=${_("Port")}>
                                <pf-v6-text-input id="edit-machine-port"
                                    @input=${(e: InputEvent) => { this._port = (e.target as HTMLInputElement).value }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>
                        </pf-v6-form>
                    </div>
                    <pf-v6-button slot="footer" variant="primary" ?loading=${this.#inProgress}
                        @click=${() => this.#changePort()}>
                        ${_("Update")}
                    </pf-v6-button>
                    <pf-v6-button slot="footer" variant="link" @click=${() => this.#cancel()}>
                        ${_("Cancel")}
                    </pf-v6-button>
                </pf-v6-modal>`;
        }

        if (tmpl === "unknown-hostkey" || tmpl === "unknown-host" || tmpl === "invalid-hostkey") {
            const hostKey = this.#errorOpts?.["host-key"] || "";
            const fp = this.#errorOpts?.["host-fingerprint"] || "";
            const keyType = hostKey ? hostKey.split(" ")[1] || "" : "";
            const scanCmd = `ssh-keyscan -t ${keyType} localhost | ssh-keygen -lf -`;
            const isInvalid = tmpl === "invalid-hostkey";
            const title = isInvalid
                ? cockpit.format(_("$0 key changed"), host)
                : cockpit.format(_("New host: $0"), host);

            return html`
                <pf-v6-modal open position="top" variant="medium" id="hosts_setup_server_dialog"
                             @close=${() => this.#cancel()}>
                    <span slot="header">${title}</span>
                    <div class="pf-v6-l-stack pf-m-gutter">
                        ${this.#dialogError ? html`<pf-v6-alert variant="danger">${this.#dialogError}</pf-v6-alert>` : nothing}
                        ${!keyType ? html`<p>${_("Loading host key...")}</p>` : isInvalid ? html`
                            <pf-v6-alert variant="danger" inline>
                                ${_("Changed keys are often the result of an operating system reinstallation. However, an unexpected change may indicate a third-party attempt to intercept your connection.")}
                            </pf-v6-alert>
                            <p>${_("To ensure that your connection is not intercepted by a malicious third-party, please verify the host key fingerprint:")}</p>
                            <code class="hostkey-fingerprint pf-v6-u-font-family-monospace">${fp}</code>
                            <p class="hostkey-type">(${keyType})</p>
                            <p>${cockpit.format(_("To verify a fingerprint, run the following on $0 while physically sitting at the machine or through a trusted network:"), host)}</p>
                            <code class="hostkey-verify-help-cmds pf-v6-u-font-family-monospace">${scanCmd}</code>
                        ` : html`
                            <p>${cockpit.format(_("You are connecting to $0 for the first time."), host)}</p>
                            <pf-v6-expandable-section toggle-text=${_("Verify fingerprint")}>
                                <div>${_("Run this command over a trusted network or physically on the remote machine:")}</div>
                                <code class="hostkey-verify-help-cmds pf-v6-u-font-family-monospace">${scanCmd}</code>
                                <div>${_("The fingerprint should match:")}</div>
                                <code class="hostkey-fingerprint pf-v6-u-font-family-monospace">${fp}</code>
                            </pf-v6-expandable-section>
                            <pf-v6-alert variant="warning" inline>
                                ${_("Malicious pages on a remote machine may affect other connected hosts")}
                            </pf-v6-alert>
                        `}
                    </div>
                    ${keyType ? html`
                        <pf-v6-button slot="footer" variant="primary" ?loading=${this.#inProgress}
                            @click=${() => this.#addHostKey()}>
                            ${_("Trust and add host")}
                        </pf-v6-button>` : nothing}
                    <pf-v6-button slot="footer" variant="link" @click=${() => this.#cancel()}>
                        ${_("Cancel")}
                    </pf-v6-button>
                </pf-v6-modal>`;
        }

        // change-auth: password or key authentication
        return html`
            <pf-v6-modal open position="top" variant="medium" id="hosts_setup_server_dialog"
                         @close=${() => this.#cancel()}>
                <span slot="header">${cockpit.format(_("Log in to $0"), this.#address)}</span>
                <div class="pf-v6-l-stack pf-m-gutter">
                    ${this.#dialogError ? html`<pf-v6-alert variant="danger">${this.#dialogError}</pf-v6-alert>` : nothing}
                    <p>${cockpit.format(_("Unable to log in to $0 using SSH key authentication. Please provide the password."), this.#address)}</p>
                    <pf-v6-form horizontal @submit=${(e: Event) => { e.preventDefault(); this.#login() }}>
                        <pf-v6-form-group label=${_("Password")}>
                            <pf-v6-text-input type="password" id="login-custom-password"
                                .value=${this._password}
                                @input=${(e: InputEvent) => { this._password = (e.target as HTMLInputElement).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>
                    </pf-v6-form>
                </div>
                <pf-v6-button slot="footer" variant="primary" ?loading=${this.#inProgress}
                    ?disabled=${this.#inProgress}
                    @click=${() => this.#login()}>
                    ${_("Log in")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link" @click=${() => this.#cancel()}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }

    private _password = '';
    private _port = '';

    #login() {
        this.#inProgress = true;
        this.#run(
            try2Connect(this.machinesIns, this.#address, {
                password: this._password,
                session: 'shared',
            }),
            (ex: any) => {
                this.#inProgress = false;
                this.#setError(ex);
            }
        );
    }

    #changePort() {
        this.#inProgress = true;
        const parts = split_connection_string(this.#address);
        parts.port = this._port;
        const address = generate_connection_string(parts.user, parts.port, parts.address);
        this.#address = address;
        this.dispatchEvent(new CustomEvent('set-address', { detail: address }));

        this.#run(
            try2Connect(this.machinesIns, address).then(() => {
                return this.machinesIns.change(parts.address, { port: parts.port });
            }),
            (ex: any) => {
                if (ex.problem !== 'no-host') {
                    // any other error means progress, save and continue
                    this.machinesIns.change(parts.address, { port: parts.port })
                        .then(() => this.#setError(ex));
                } else {
                    this.#inProgress = false;
                    this.#setError(ex);
                }
            }
        );
    }

    #addHostKey() {
        this.#inProgress = true;
        const key = this.#errorOpts?.["host-key"];
        if (!key) return;

        const machine = this.machinesIns.lookup(this.#address);
        let q;
        if (!machine || machine.on_disk) {
            q = this.machinesIns.add_key(key);
        } else {
            q = this.machinesIns.change(this.#address, { host_key: key });
        }

        this.#run(q.then(() => {
            return try2Connect(this.machinesIns, this.#address, {}).catch((ex: any) => {
                if ((ex.problem == "invalid-hostkey" || ex.problem == "unknown-hostkey") && machine && !machine.on_disk)
                    this.machinesIns.change(this.#address, { host_key: null });
                else {
                    this.#inProgress = false;
                    throw ex;
                }
            });
        }));
    }
}

@customElement('cockpit-add-machine-dialog')
export class AddMachineDialog extends LitElement {
    @property({ attribute: false }) accessor machinesIns: any;
    @property() accessor fullAddress = '';
    @property() accessor oldAddress = '';
    @property() accessor dialogError = '';

    @state() accessor #user = '';
    @state() accessor #address = '';
    @state() accessor #color = '';
    @state() accessor #addressError = '';
    @state() accessor #inProgress = false;

    #oldMachine: any = null;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        let address_parts = null;
        if (this.fullAddress)
            address_parts = split_connection_string(this.fullAddress);

        this.#address = address_parts ? (address_parts.address + (address_parts.port ? ":" + address_parts.port : "")) : "";
        this.#user = address_parts?.user || "";

        this.#color = this.machinesIns.unused_color();
        if (this.oldAddress) {
            this.#oldMachine = this.machinesIns.lookup(this.oldAddress);
            if (this.#oldMachine) {
                this.#color = this.#rgb2Hex(this.#oldMachine.color);
                if (!this.#oldMachine.visible)
                    this.#oldMachine = null;
            }
        }
    }

    #rgb2Hex(c: string) {
        if (c[0] === "#") return c;
        const colors = /rgb\((\d*), (\d*), (\d*)\)/.exec(c);
        if (!colors) return c;
        return "#" + [colors[1], colors[2], colors[3]]
            .map(d => ("0" + parseInt(d, 10).toString(16)).slice(-2)).join("");
    }

    #onAddressChange() {
        let error = "";
        if (this.#address.search(/\s+/) !== -1)
            error = _("The IP address or hostname cannot contain whitespace.");
        else {
            const machine = this.machinesIns.lookup(this.#address);
            const machine_address = machine ? full_address(this.machinesIns, machine.address) : undefined;
            if (machine && machine.on_disk && machine_address != this.oldAddress) {
                if (machine.visible)
                    error = _("This machine has already been added.");
            }
        }
        this.#addressError = error;
        return error;
    }

    #onAddHost() {
        const parts = split_connection_string(this.#address);
        const address = generate_connection_string(this.#user || parts.user, parts.port, parts.address);

        if (this.#onAddressChange()) return;

        this.dispatchEvent(new CustomEvent('set-address', { detail: address }));

        if (this.#oldMachine && address === this.#oldMachine.connection_string) {
            this.dispatchEvent(new CustomEvent('set-error', { detail: null }));
            this.#inProgress = true;
            this.dispatchEvent(new CustomEvent('run', {
                detail: {
                    promise: this.machinesIns.change(this.#oldMachine.key, { color: this.#color }),
                    failure: () => { this.#inProgress = false },
                }
            }));
            return;
        }

        this.dispatchEvent(new CustomEvent('set-error', { detail: null }));
        this.#inProgress = true;

        this.dispatchEvent(new CustomEvent('set-goal', {
            detail: () => {
                const parts = split_connection_string(this.#address);
                const address = generate_connection_string(this.#user || parts.user, parts.port, parts.address);
                return this.machinesIns.add(address, this.#color).then(() => {
                    if (this.#oldMachine && this.#oldMachine != this.machinesIns.lookup(address))
                        return this.machinesIns.change(this.#oldMachine.key, { visible: false });
                });
            }
        }));

        if (!window.sessionStorage.getItem("connection-warning-shown")) {
            this.dispatchEvent(new CustomEvent('set-error', {
                detail: { problem: "danger", command: "close" }
            }));
        } else {
            this.dispatchEvent(new CustomEvent('run', {
                detail: {
                    promise: try2Connect(this.machinesIns, address),
                    failure: (ex: any) => {
                        if (ex.problem === "no-host") {
                            ex.problem = "not-found";
                        }
                        this.#inProgress = false;
                        this.dispatchEvent(new CustomEvent('set-error', { detail: ex }));
                    },
                }
            }));
        }
    }

    override render() {
        const title = this.#oldMachine ? _("Edit host") : _("Add new host");
        const submitText = this.#oldMachine ? _("Set") : _("Add");

        const invisible = this.machinesIns.addresses.filter((addr: string) => {
            const m = this.machinesIns.lookup(addr);
            return !m || !m.visible;
        });

        return html`
            <pf-v6-modal open position="top" variant="medium" id="hosts_setup_server_dialog"
                         @close=${() => this.dispatchEvent(new Event('close'))}>
                <span slot="header">${title}</span>
                <div class="pf-v6-l-stack pf-m-gutter">
                    ${this.dialogError ? html`<pf-v6-alert variant="danger">${this.dialogError}</pf-v6-alert>` : nothing}
                    <pf-v6-form horizontal @submit=${(e: Event) => { e.preventDefault(); this.#onAddHost() }}>
                        <pf-v6-form-group label=${_("Host")}>
                            <pf-v6-text-input id="add-machine-address"
                                .value=${this.#address}
                                ?disabled=${this.oldAddress === "localhost"}
                                @input=${(e: InputEvent) => { this.#address = (e.target as HTMLInputElement).value }}
                                @blur=${() => this.#onAddressChange()}>
                            </pf-v6-text-input>
                            <datalist id="options">
                                ${invisible.map((a: string) => html`<option value=${a}></option>`)}
                            </datalist>
                            ${this.#addressError
                                ? html`<small class="pf-v6-c-helper-text__item pf-m-error">${this.#addressError}</small>`
                                : html`<small class="pf-v6-c-helper-text__item">${_("Can be a hostname, IP address, alias name, or ssh:// URI")}</small>`
                            }
                        </pf-v6-form-group>
                        <pf-v6-form-group label=${_("User name")}>
                            <pf-v6-text-input id="add-machine-user"
                                .value=${this.#user}
                                ?disabled=${this.oldAddress === "localhost"}
                                @input=${(e: InputEvent) => { this.#user = (e.target as HTMLInputElement).value }}>
                            </pf-v6-text-input>
                            <small class="pf-v6-c-helper-text__item">${_("When empty, connect with the current user")}</small>
                        </pf-v6-form-group>
                        <pf-v6-form-group label=${_("Color")}>
                            <input type="color" .value=${this.#color}
                                   @input=${(e: InputEvent) => { this.#color = (e.target as HTMLInputElement).value }} />
                        </pf-v6-form-group>
                    </pf-v6-form>
                </div>
                <pf-v6-button slot="footer" variant="primary" ?loading=${this.#inProgress}
                    ?disabled=${this.#address === "" || this.#addressError !== "" || this.#inProgress}
                    @click=${() => this.#onAddHost()}>
                    ${submitText}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link" @click=${() => this.dispatchEvent(new Event('close'))}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-host-modal': HostModal;
        'cockpit-host-modal-inner': HostModalInner;
        'cockpit-add-machine-dialog': AddMachineDialog;
    }
}
