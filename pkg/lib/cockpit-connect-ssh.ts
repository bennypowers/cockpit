/*
 * Copyright (C) 2024 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

/* Dialogs for setting up SSH connection to a remote host. The central and only exported function here is
 * connect_host() at the very bottom of this file.
 */

import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import cockpit from "cockpit";
import * as credentials from "credentials";
import { type Dialogs, type DialogResult } from "dialogs";

// @ts-expect-error: magic verbatim string import, not a JS module
import ssh_show_default_key_sh from "./ssh-show-default-key.sh";
// @ts-expect-error: magic verbatim string import, not a JS module
import ssh_add_key_sh from "./ssh-add-key.sh";

const _ = cockpit.gettext;

function debug(...args: unknown[]) {
    if (window.debugging === "all" || window.debugging?.includes("connect-ssh"))
        console.debug("cockpit-connect-ssh:", ...args);
}

type Address = {
    address: string,
    port?: number,
    user?: string
};

function split_connection_string(conn_to: string): Address {
    const addr: Address = { address: "" };
    let user_spot = -1;
    let port_spot = -1;

    if (conn_to) {
        user_spot = conn_to.lastIndexOf('@');
        port_spot = conn_to.lastIndexOf(':');
    }

    if (user_spot > 0) {
        addr.user = conn_to.substring(0, user_spot);
        conn_to = conn_to.substring(user_spot + 1);
        port_spot = conn_to.lastIndexOf(':');
    }

    if (port_spot > -1) {
        const port = parseInt(conn_to.substring(port_spot + 1), 10);
        if (!isNaN(port)) {
            addr.port = port;
            conn_to = conn_to.substring(0, port_spot);
        }
    }

    addr.address = conn_to;
    return addr;
}

function try_connect(options: cockpit.ChannelOptions): Promise<void> {
    return new Promise((resolve, reject) => {
        // `binary: false` is the default, but https://github.com/microsoft/TypeScript/issues/58977
        const client = cockpit.channel({ ...options, payload: "echo", binary: false });
        client.send("x");
        client.addEventListener("message", () => {
            resolve();
            client.close();
        });
        client.addEventListener("close", (_ev, options) => reject(options));
    });
}

@customElement('ssh-unknown-host-dialog')
class UnknownHostDialog extends LitElement {
    @property({ attribute: false }) accessor host = '';
    @property({ attribute: false }) accessor error: cockpit.JsonObject = {};
    @property({ attribute: false }) accessor dialogResult!: DialogResult<void>;

    @state() accessor #inProgress = false;
    @state() accessor #verifyExpanded = false;
    @state() accessor #dialogError = '';

    override createRenderRoot() {
        return this;
    }

    async #onAddKey() {
        this.#inProgress = true;
        debug("onAddKey", this.error);
        try {
            const host_key = (this.error["host-key"] as string).trim();
            await cockpit.script(ssh_add_key_sh, [host_key, "known_hosts"], { err: "message" });
            this.dialogResult.resolve();
        } catch (ex) { // not-covered: OS error
            this.#dialogError = (ex as cockpit.BasicError).toString(); // not-covered: OS error
            this.#inProgress = false; // not-covered: OS error
        }
    }

    override render() {
        cockpit.assert(this.error["host-key"] && this.error["host-fingerprint"],
                       "UnknownHostDialog needs a host-key and host-fingerprint in error");
        const host_key: string = (this.error["host-key"] as string).trim();
        const host_fp = this.error["host-fingerprint"] as string;

        const key_type = host_key.split(" ")[1];
        cockpit.assert(key_type, "host-key did not include a key type");

        const scan_cmd = `ssh-keyscan -t ${key_type} localhost | ssh-keygen -lf -`;

        const address = split_connection_string(this.host);

        const title = cockpit.format(this.error.problem === "invalid-hostkey" ? _("$0 key changed") : _("Unknown host: $0"),
                                     address.address);
        const submitText = _("Trust and add host");

        let body;
        if (this.error.problem === "invalid-hostkey") {
            body = html`
                <pf-v6-alert variant="danger" inline>
                    <span slot="header">${_("Changed keys are often the result of an operating system reinstallation. However, an unexpected change may indicate a third-party attempt to intercept your connection.")}</span>
                </pf-v6-alert>
                <p>${_("To ensure that your connection is not intercepted by a malicious third-party, please verify the host key fingerprint:")}</p>
                <div class="hostkey-fingerprint pf-v6-u-font-family-monospace">${host_fp}</div>
                <p class="hostkey-type">(${key_type})</p>
                <p>${cockpit.format(_("To verify a fingerprint, run the following on $0 while physically sitting at the machine or through a trusted network:"), address.address)}</p>
                <div class="hostkey-verify-help-cmds pf-v6-u-font-family-monospace">${scan_cmd}</div>
                <p>${_("The resulting fingerprint is fine to share via public methods, including email.")}</p>
                <p>${_("If the fingerprint matches, click 'Trust and add host'. Otherwise, do not connect and contact your administrator.")}</p>`;
        } else {
            body = html`
                <p>${cockpit.format(_("You are connecting to $0 for the first time."), address.address)}</p>
                <details ?open=${this.#verifyExpanded}
                         @toggle=${(e: Event) => { this.#verifyExpanded = (e.target as HTMLDetailsElement).open }}>
                    <summary>${_("Verify fingerprint")}</summary>
                    <div>${_("Run this command over a trusted network or physically on the remote machine:")}</div>
                    <div class="hostkey-verify-help hostkey-verify-help-cmds pf-v6-u-font-family-monospace">${scan_cmd}</div>
                    <div>${_("The fingerprint should match:")}</div>
                    <div class="hostkey-verify-help hostkey-fingerprint pf-v6-u-font-family-monospace">${host_fp}</div>
                </details>`;
        }

        return html`
            <pf-v6-modal id="ssh-unknown-host-dialog" open
                position="top" variant="medium"
                @cancel=${(e: Event) => { e.preventDefault(); this.dialogResult.reject("cancel") }}>
                <span slot="header">${title}</span>
                <div class="pf-v6-l-stack pf-m-gutter">
                    ${this.#dialogError ? html`<cockpit-modal-error .dialogError=${this.#dialogError}></cockpit-modal-error>` : nothing}
                    ${body}
                </div>
                <pf-v6-button slot="footer" variant="primary" @click=${() => this.#onAddKey()}
                    ?loading=${this.#inProgress} ?disabled=${this.#inProgress}>
                    ${submitText}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link" class="btn-cancel"
                    @click=${() => this.dialogResult.reject("cancel")}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

interface DefaultSshKey {
    name: string;
    type?: string;
    exists: boolean;
    encrypted: boolean;
}

@customElement('ssh-change-auth-dialog')
class ChangeAuthDialog extends LitElement {
    @property({ attribute: false }) accessor host = '';
    @property({ attribute: false }) accessor user: string | undefined;
    @property({ attribute: false }) accessor error: cockpit.JsonObject = {};
    @property({ attribute: false }) accessor dialogResult!: DialogResult<void>;

    @state() accessor #auth = 'password';
    @state() accessor #setup_ssh = false;
    @state() accessor #custom_password = '';
    @state() accessor #custom_password_error = '';
    @state() accessor #locked_identity_password = '';
    @state() accessor #locked_identity_password_error = '';
    @state() accessor #login_setup_new_key_password = '';
    @state() accessor #login_setup_new_key_password2 = '';
    @state() accessor #login_setup_new_key_password2_error = '';
    @state() accessor #userInfo: cockpit.UserInfo | null = null;
    @state() accessor #default_ssh_key: DefaultSshKey | null = null;
    @state() accessor #identity_path: string | null = null;
    @state() accessor #in_progress = true;
    @state() accessor #dialogError = '';

    #keys_instance: any = null;

    override createRenderRoot() {
        return this;
    }

    #keys() {
        if (!this.#keys_instance)
            this.#keys_instance = credentials.keys_instance();
        return this.#keys_instance;
    }

    #updateIdentity() {
        const e = this.error.error as string;
        this.#identity_path = e?.startsWith("locked identity") ? e.split(": ")[1] : null;
    }

    override async connectedCallback() {
        super.connectedCallback();
        try {
            const user = await cockpit.user();
            const output = await cockpit.script(ssh_show_default_key_sh, [], { });
            const info = output.split("\n");
            let default_ssh_key: DefaultSshKey;
            if (info[0])
                default_ssh_key = {
                    name: info[0],
                    exists: true,
                    encrypted: info[1] === "encrypted",
                };
            else
                default_ssh_key = {
                    name: user.home + "/.ssh/id_rsa",
                    type: "rsa",
                    exists: false,
                    encrypted: false,
                };

            this.#in_progress = false;
            this.#default_ssh_key = default_ssh_key;
            this.#userInfo = user;
            this.#updateIdentity();
        } catch (ex) { // not-covered: OS error
            this.#dialogError = (ex as cockpit.BasicError).toString(); // not-covered: ditto
            this.#in_progress = false; // not-covered: ditto
        }
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        this.#keys_instance?.close();
        this.#keys_instance = null;
    }

    #getSupports() {
        const methods = this.error["auth-method-results"] as cockpit.JsonObject;
        return {
            offer_login_password: methods.password && methods.password !== "no-server-support",
            offer_key_password: this.#identity_path !== null,
        };
    }

    async #maybe_create_key(passphrase: string) {
        const key = this.#default_ssh_key!;
        if (!key.exists)
            await this.#keys().create(key.name, key.type, passphrase);
    }

    async #authorize_key() {
        const key = this.#default_ssh_key!;
        const pubkey = await this.#keys().get_pubkey(key.name);
        await cockpit.script(
            ssh_add_key_sh, [pubkey.trim()],
            { host: this.host, ...this.user && { user: this.user }, err: "message" }
        );
    }

    async #maybe_unlock_key() {
        const { offer_login_password, offer_key_password } = this.#getSupports();
        const both = offer_login_password && offer_key_password;

        if ((both && this.#auth === "key") || (!both && offer_key_password))
            await this.#keys().load(this.#identity_path, this.#locked_identity_password);
    }

    async #login() {
        const options: cockpit.ChannelOptions = { host: this.host };
        if (this.user)
            options.user = this.user;

        let custom_password_error = "";
        let locked_identity_password_error = "";
        let login_setup_new_key_password2_error = "";

        const { offer_login_password, offer_key_password } = this.#getSupports();
        const both = offer_login_password && offer_key_password;

        if ((both && this.#auth === "password") || (!both && offer_login_password)) {
            if (!this.#custom_password)
                custom_password_error = _("The password can not be empty");

            options.password = this.#custom_password;
        }

        if ((offer_key_password && !(both && this.#auth === "password")) && !this.#locked_identity_password)
            locked_identity_password_error = _("The key password can not be empty");
        if (this.#setup_ssh && this.#login_setup_new_key_password !== this.#login_setup_new_key_password2)
            login_setup_new_key_password2_error = _("The key passwords do not match");

        this.#custom_password_error = custom_password_error;
        this.#locked_identity_password_error = locked_identity_password_error;
        this.#login_setup_new_key_password2_error = login_setup_new_key_password2_error;

        if (custom_password_error || locked_identity_password_error || login_setup_new_key_password2_error)
            return;

        this.#in_progress = true;

        try {
            await this.#maybe_unlock_key();
            await try_connect(options);
            if (this.#setup_ssh) {
                await this.#maybe_create_key(this.#login_setup_new_key_password);
                await this.#authorize_key();
            }
            this.dialogResult.resolve();
        } catch (ex) {
            const err = ex as cockpit.JsonObject;
            if (err.problem === "no-cockpit")
                // this is handled in a separate dialog, and the SSH connection succeeded at this point
                this.dialogResult.reject(err);
            this.#in_progress = false;
            this.#dialogError = cockpit.message(err);
        }
    }

    override render() {
        const { offer_login_password, offer_key_password } = this.#getSupports();
        const both = offer_login_password && offer_key_password;

        let offer_key_setup = true;
        if (!this.#default_ssh_key)
            offer_key_setup = false;
        else if (this.#identity_path) {
            offer_key_setup = false;
        }

        const address = split_connection_string(this.host);
        const title = cockpit.format(_("Log in to $0"), address.address);
        const submitText = _("Log in");
        let statement = nothing;

        if (!offer_login_password && !offer_key_password)
            statement = html`<p>${cockpit.format(_("Unable to log in to $0. The host does not accept password login or any of your SSH keys."), this.host)}</p>`;
        else if (offer_login_password && !offer_key_password)
            statement = html`<p>${cockpit.format(_("Unable to log in to $0 using SSH key authentication. Please provide the password."), this.host)}</p>`;
        else if (offer_key_password && !offer_login_password)
            statement = html`<p>${cockpit.format(_("The SSH key for logging in to $0 is protected by a password, and the host does not allow logging in with a password. Please provide the password of the key at $1."), this.host, this.#identity_path)}</p>`;
        else if (both)
            statement = html`<p>${cockpit.format(_("The SSH key for logging in to $0 is protected. You can log in with either your login password or by providing the password of the key at $1."), this.host, this.#identity_path)}</p>`;

        let ssh_key_text: string | null = null;
        let ssh_key_details = nothing;
        if (this.#default_ssh_key) {
            const key = this.#default_ssh_key.name;
            const luser = this.#userInfo!.name;
            const lhost = "localhost";
            const afile = "~/.ssh/authorized_keys";
            const ruser = this.user || address.user || this.#userInfo!.name;
            if (!this.#default_ssh_key.exists) {
                ssh_key_text = _("Create a new SSH key and authorize it");
                ssh_key_details = html`
                    <p>${cockpit.format(_("A new SSH key at $0 will be created for $1 on $2 and it will be added to the $3 file of $4 on $5."), key, luser, lhost, afile, ruser, address.address)}</p>
                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="login-setup-new-key-password">
                            <span class="pf-v6-c-form__label-text">${_("Key password")}</span>
                        </label>
                        <div class="pf-v6-c-form__group-control">
                            <input class="pf-v6-c-form-control" type="password" id="login-setup-new-key-password"
                                .value=${this.#login_setup_new_key_password}
                                @input=${(e: Event) => { this.#login_setup_new_key_password = (e.target as HTMLInputElement).value }} />
                        </div>
                    </div>
                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="login-setup-new-key-password2">
                            <span class="pf-v6-c-form__label-text">${_("Confirm key password")}</span>
                        </label>
                        <div class="pf-v6-c-form__group-control">
                            <input class="pf-v6-c-form-control" type="password" id="login-setup-new-key-password2"
                                .value=${this.#login_setup_new_key_password2}
                                @input=${(e: Event) => { this.#login_setup_new_key_password2 = (e.target as HTMLInputElement).value }} />
                            ${this.#login_setup_new_key_password2_error
                                ? html`<cockpit-form-helper .helperTextInvalid=${this.#login_setup_new_key_password2_error}></cockpit-form-helper>`
                                : nothing}
                        </div>
                    </div>`;
            } else {
                ssh_key_text = _("Authorize SSH key");
                ssh_key_details = html`<p>${cockpit.format(_("The SSH key $0 of $1 on $2 will be added to the $3 file of $4 on $5."), key, luser, lhost, afile, ruser, address.address)}</p>`;
            }
        }

        const body = html`
            ${statement}
            <br />
            ${(offer_login_password || offer_key_password)
                ? html`
                <form class="pf-v6-c-form pf-m-horizontal" @submit=${(e: Event) => { e.preventDefault(); this.#login() }}>
                    ${both ? html`
                        <div class="pf-v6-c-form__group">
                            <label class="pf-v6-c-form__label">
                                <span class="pf-v6-c-form__label-text">${_("Authentication")}</span>
                            </label>
                            <div class="pf-v6-c-form__group-control pf-m-inline">
                                <div class="pf-v6-c-radio">
                                    <input class="pf-v6-c-radio__input" type="radio" name="auth-method"
                                        id="auth-password" value="password"
                                        ?checked=${this.#auth === "password"}
                                        @change=${() => { this.#auth = "password" }} />
                                    <label class="pf-v6-c-radio__label" for="auth-password">${_("Password")}</label>
                                </div>
                                <div class="pf-v6-c-radio">
                                    <input class="pf-v6-c-radio__input" type="radio" name="auth-method"
                                        id="auth-key" value="key"
                                        ?checked=${this.#auth === "key"}
                                        @change=${() => { this.#auth = "key" }} />
                                    <label class="pf-v6-c-radio__label" for="auth-key">${_("SSH key")}</label>
                                </div>
                            </div>
                        </div>
                    ` : nothing}
                    ${((both && this.#auth === "password") || (!both && offer_login_password)) ? html`
                        <div class="pf-v6-c-form__group">
                            <label class="pf-v6-c-form__label" for="login-custom-password">
                                <span class="pf-v6-c-form__label-text">${_("Password")}</span>
                            </label>
                            <div class="pf-v6-c-form__group-control">
                                <input class="pf-v6-c-form-control" type="password" id="login-custom-password"
                                    .value=${this.#custom_password}
                                    @input=${(e: Event) => { this.#custom_password = (e.target as HTMLInputElement).value }} />
                                ${this.#custom_password_error
                                    ? html`<cockpit-form-helper .helperTextInvalid=${this.#custom_password_error}></cockpit-form-helper>`
                                    : nothing}
                            </div>
                        </div>
                    ` : nothing}
                    ${((both && this.#auth === "key") || (!both && offer_key_password)) ? html`
                        <div class="pf-v6-c-form__group">
                            <label class="pf-v6-c-form__label" for="locked-identity-password">
                                <span class="pf-v6-c-form__label-text">${_("Key password")}</span>
                            </label>
                            <div class="pf-v6-c-form__group-control">
                                <input class="pf-v6-c-form-control" type="password" id="locked-identity-password"
                                    autocomplete="new-password"
                                    .value=${this.#locked_identity_password}
                                    @input=${(e: Event) => { this.#locked_identity_password = (e.target as HTMLInputElement).value }} />
                                <cockpit-form-helper
                                    .helperText=${cockpit.format(_("The SSH key $0 will be made available for the remainder of the session and will be available for login to other hosts as well."), this.#identity_path)}
                                    .helperTextInvalid=${this.#locked_identity_password_error}></cockpit-form-helper>
                            </div>
                        </div>
                    ` : nothing}
                    ${offer_key_setup ? html`
                        <div class="pf-v6-c-form__group">
                            <label class="pf-v6-c-form__label">
                                <span class="pf-v6-c-form__label-text">${_("SSH key login")}</span>
                            </label>
                            <div class="pf-v6-c-form__group-control pf-m-inline">
                                <div class="pf-v6-c-check">
                                    <input class="pf-v6-c-check__input" type="checkbox" id="login-setup-keys"
                                        ?checked=${this.#setup_ssh}
                                        @change=${(e: Event) => { this.#setup_ssh = (e.target as HTMLInputElement).checked }} />
                                    <label class="pf-v6-c-check__label" for="login-setup-keys">${ssh_key_text}</label>
                                </div>
                                ${this.#setup_ssh ? ssh_key_details : nothing}
                            </div>
                        </div>
                    ` : nothing}
                </form>`
                : nothing}`;

        const onCancel = () => this.dialogResult.reject("cancel");

        return html`
            <pf-v6-modal id="ssh-change-auth-dialog" open
                position="top" variant="medium"
                @cancel=${(e: Event) => { e.preventDefault(); onCancel() }}>
                <span slot="header">${title}</span>
                <div class="pf-v6-l-stack pf-m-gutter">
                    ${this.#dialogError ? html`<cockpit-modal-error .dialogError=${this.#dialogError}></cockpit-modal-error>` : nothing}
                    ${body}
                </div>
                <pf-v6-button slot="footer" variant="primary" @click=${() => this.#login()}
                    ?loading=${this.#in_progress}
                    ?disabled=${this.#in_progress || (!offer_login_password && !offer_key_password) || !this.#default_ssh_key || !this.error}>
                    ${submitText}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link" class="btn-cancel"
                    @click=${onCancel}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

@customElement('ssh-not-supported-dialog')
class NotSupportedDialog extends LitElement {
    @property({ attribute: false }) accessor host = '';
    @property({ attribute: false }) accessor error: cockpit.JsonObject = {};
    @property({ attribute: false }) accessor dialogResult!: DialogResult<void>;

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <pf-v6-modal id="ssh-not-supported-dialog" open
                position="top" variant="medium"
                @cancel=${(e: Event) => { e.preventDefault(); this.dialogResult.reject(this.error) }}>
                <span slot="header">${_("Cockpit is not installed")}</span>
                <div class="pf-v6-l-stack pf-m-gutter">
                    <p>${cockpit.format(_("A compatible version of Cockpit is not installed on $0."), this.host)}</p>
                </div>
                <pf-v6-button slot="footer" variant="secondary" class="btn-cancel"
                    @click=${() => this.dialogResult.reject(this.error)}>
                    ${_("Close")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

// Map from problem codes to dialog render functions
// Each returns a TemplateResult for use with Dialogs.run()
const error_dialog_renderers: Record<string, (result: DialogResult<void>, props: { host: string, user?: string, error: cockpit.JsonObject }) => ReturnType<typeof html>> = {
    "unknown-hostkey": (result, props) => html`
        <ssh-unknown-host-dialog .host=${props.host} .error=${props.error} .dialogResult=${result}></ssh-unknown-host-dialog>`,
    "invalid-hostkey": (result, props) => html`
        <ssh-unknown-host-dialog .host=${props.host} .error=${props.error} .dialogResult=${result}></ssh-unknown-host-dialog>`,
    "authentication-failed": (result, props) => html`
        <ssh-change-auth-dialog .host=${props.host} .user=${props.user} .error=${props.error} .dialogResult=${result}></ssh-change-auth-dialog>`,
    "no-cockpit": (result, props) => html`
        <ssh-not-supported-dialog .host=${props.host} .error=${props.error} .dialogResult=${result}></ssh-not-supported-dialog>`,
};

/**
 * Set up SSH connection to a remote host
 *
 * Cockpit channels support running on a remote machine through SSH via the
 * `host` channel option. This only works (without additional authentication
 * options) if the SSH connection was already established (e.g. through the
 * deprecated shell's "Add Host" feature), or can be established
 * noninteractively (e.g. if you have a passwordless SSH key, or a special
 * noninteractive configuration block in your ~/.ssh/config for the target host).
 *
 * For all other cases, call this function first. It shows various dialogs where
 * the user can specify a login password or unlock their SSH key. If the user
 * does not already have an SSH key, the dialog also offers to create one. It
 * also offers to authorize the user's SSH key to the remote machine/user.
 *
 * Arguments:
 * @dialog_context: The page's `Dialogs` context, see ./dialogs.ts
 * @host: Same `[user@]host[:port]` format as the channel option; must be
 *        *exactly* the same as for opening the channel afterwards
 * @user: Same as the channel option; overrides `user@` portion of @host
 * Returns: Nothing on success. Afterwards the SSH connection is established and
 *          you can use the `host` option in channels. Throws a "cancel"
 *          exception if the user cancelled the dialog. Most SSH errors are
 *          handled in the dialogs, but you still have to expect and check for
 *          other Cockpit errors with the usual `{ problem: "...", ... }` structure.
 *
 * See pkg/playground/remote.tsx for an example how to use this function.
 *
 * [1] https://github.com/cockpit-project/cockpit/blob/main/doc/protocol.md#command-init
 */
export async function connect_host(dialog_context: Dialogs, host: string, user?: string) {
    const options: cockpit.ChannelOptions = { host, ...user && { user } };
    while (true) {
        try {
            await try_connect(options);
            debug(host, "succeeded");
            break;
        } catch (_ex) {
            const ex = _ex as cockpit.JsonObject;
            // unknown host or changed host key -> re-try with private session to get its host key
            if ((ex.problem === "unknown-host" || ex.problem === "invalid-hostkey") && !ex["host-key"]) {
                debug(host, "failed with unknown-host, retrying with private session");
                options.session = "private";
                continue;
            } else {
                // reset
                delete options.session;
            }

            const renderer = error_dialog_renderers[ex.problem as string];
            if (renderer) {
                debug(host, "failed with:", ex, "mapping to dialog");
                try {
                    const result = await dialog_context.run(
                        (dialogResult) => renderer(dialogResult, { host, user, error: ex })
                    );
                    debug(host, "dialog result:", result);
                } catch (_ex) {
                    const dialog_error = _ex as cockpit.JsonObject;
                    debug(host, "dialog failed with:", dialog_error);
                    if (dialog_error.problem === "no-cockpit") {
                        // avoid another SSH connection
                        await dialog_context.run(
                            (dialogResult) => error_dialog_renderers["no-cockpit"](dialogResult, { host, user, error: dialog_error })
                        );
                    } else {
                        throw dialog_error;
                    }
                }
            } else {
                debug(host, "terminally failed with:", ex);
                throw ex;
            }
        }
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'ssh-unknown-host-dialog': UnknownHostDialog;
        'ssh-change-auth-dialog': ChangeAuthDialog;
        'ssh-not-supported-dialog': NotSupportedDialog;
    }
}
