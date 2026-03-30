/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import { dialogsContext, type Dialogs } from "dialogs.js";

const _ = cockpit.gettext;

export function host_superuser_storage_key(host: string | undefined) {
    if (!host)
        host = cockpit.transport.host;

    const local_key = window.localStorage.getItem("superuser-key");
    if (host == "localhost")
        return local_key;
    else if (host.indexOf("@") >= 0)
        return "superuser:" + host;
    else if (local_key)
        return local_key + "@" + host;
    else
        return null;
}

function sudo_polish(msg: string): string;
function sudo_polish(msg: null): null;
function sudo_polish(msg: string | null): string | null {
    if (!msg) return msg;
    msg = msg.replace(/^\[sudo] /, "");
    return msg[0].toUpperCase() + msg.slice(1);
}

interface Method {
    v: { label: { v: string; } };
}

export interface SuperuserProxy extends cockpit.DBusProxy {
    Current: string;
    Bridges: string[];
    Methods: Record<string, Method>;

    Start(method: string): Promise<void>;
    Stop(): Promise<void>;
    Answer(val: string): Promise<void>;
}

export function superuser_proxy(bus?: cockpit.DBusClient) {
    if (!bus)
        bus = cockpit.dbus(null, { bus: "internal" });
    return bus.proxy("cockpit.Superuser", "/superuser") as SuperuserProxy;
}

// --- Unlock Dialog ---

@customElement('cockpit-superuser-unlock')
export class SuperuserUnlockDialog extends LitElement {
    @property({ attribute: false }) accessor proxy!: SuperuserProxy;
    @property() accessor host: string | undefined;

    @state() accessor #methods: string[] | null = null;
    @state() accessor #method: string | false = false;
    @state() accessor #busy = false;
    @state() accessor #prompt: { message: string, prompt: string, echo: boolean } | null = null;
    @state() accessor #message: string | null = null;
    @state() accessor #error: string | null = null;
    @state() accessor #errorVariant: 'danger' | 'warning' | null = null;
    @state() accessor #value = '';

    #didPrompt = false;
    #onPromptBound: any = null;
    #closeCallback: (() => void) | null = null;

    override createRenderRoot() { return this; }

    set onClose(fn: () => void) { this.#closeCallback = fn; }

    override connectedCallback() {
        super.connectedCallback();
        this.#init();
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        if (this.#onPromptBound)
            this.proxy.removeEventListener("Prompt", this.#onPromptBound);
    }

    #close() {
        this.#closeCallback?.();
    }

    #cancel() {
        this.proxy.Stop();
        this.#close();
    }

    #init() {
        this.proxy.Stop().finally(() => {
            if (this.proxy.Bridges.length === 0) {
                this.#error = _("No methods to gain administrative access are available (sudo -A, pkexec).");
            } else if (this.proxy.Methods) {
                const ids = Object.keys(this.proxy.Methods);
                if (ids.length == 0)
                    this.#start(this.proxy.Bridges[0]);
                else if (ids.length == 1)
                    this.#start(ids[0]);
                else {
                    this.#methods = ids;
                    this.#method = ids[0];
                }
            } else {
                this.#start(this.proxy.Bridges[0]);
            }
        });
    }

    #start(method: string) {
        this.#busy = true;
        this.#didPrompt = false;

        const onprompt = (_event: Event, message: string, prompt: string, def: string, echo: boolean, error: string) => {
            this.#busy = false;
            this.#prompt = {
                message: sudo_polish(message),
                prompt: sudo_polish(prompt),
                echo
            };
            this.#value = def;
            if (error) {
                this.#error = sudo_polish(error);
                this.#errorVariant = this.#didPrompt ? 'danger' : 'warning';
            }
            this.#didPrompt = true;
        };

        this.#onPromptBound = onprompt;
        this.proxy.addEventListener("Prompt", onprompt);

        this.proxy.Start(method)
            .then(() => {
                this.proxy.removeEventListener("Prompt", onprompt);
                const key = host_superuser_storage_key(this.host);
                if (key) window.localStorage.setItem(key, method);
                if (this.#didPrompt) {
                    this.#close();
                } else {
                    this.#busy = false;
                    this.#prompt = null;
                    this.#message = _("You now have administrative access.");
                }
            })
            .catch((err: cockpit.BasicError) => {
                console.warn(err);
                this.proxy.removeEventListener("Prompt", onprompt);
                if (err && err.message != "cancelled") {
                    this.#busy = false;
                    this.#prompt = null;
                    this.#error = sudo_polish(err.toString());
                } else {
                    this.#close();
                }
            });
    }

    #apply() {
        this.proxy.Answer(this.#value);
        this.#error = null;
        this.#busy = true;
    }

    override render() {
        if (this.#prompt) {
            const p = this.#prompt;
            if (!p.message && !p.prompt) {
                p.message = _("Please authenticate to gain administrative access");
                p.prompt = _("Password");
            }
            return html`
                <pf-v6-modal open position="top" variant="medium"
                             @close=${() => this.#cancel()}>
                    <span slot="header">${_("Switch to administrative access")}</span>
                    <pf-v6-form horizontal @submit=${(e: Event) => { e.preventDefault(); this.#apply() }}>
                        ${this.#error ? html`<pf-v6-alert variant=${this.#errorVariant || 'danger'} inline>${this.#error}</pf-v6-alert>` : nothing}
                        ${p.message ? html`<span>${p.message}</span>` : nothing}
                        <pf-v6-form-group label=${p.prompt}>
                            <pf-v6-text-input
                                id="switch-to-admin-access-password"
                                type=${!p.echo ? 'password' : 'text'}
                                .value=${this.#value}
                                ?disabled=${this.#busy}
                                @input=${(e: InputEvent) => { this.#value = (e.target as HTMLInputElement).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>
                    </pf-v6-form>
                    <pf-v6-button slot="footer" variant="primary" ?loading=${this.#busy} ?disabled=${this.#busy}
                        @click=${() => this.#apply()}>
                        ${_("Authenticate")}
                    </pf-v6-button>
                    <pf-v6-button slot="footer" variant="link" @click=${() => this.#cancel()}>
                        ${_("Cancel")}
                    </pf-v6-button>
                </pf-v6-modal>`;
        }

        if (this.#message) {
            return html`
                <pf-v6-modal open position="top" variant="medium"
                             @close=${() => this.#close()}>
                    <span slot="header">${_("Administrative access")}</span>
                    <p>${this.#message}</p>
                    <pf-v6-button slot="footer" variant="secondary" @click=${() => this.#close()}>
                        ${_("Close")}
                    </pf-v6-button>
                </pf-v6-modal>`;
        }

        if (this.#error) {
            return html`
                <pf-v6-modal open position="top" variant="medium"
                             @close=${() => this.#close()}>
                    <span slot="header">${_("Problem becoming administrator")}</span>
                    <p>${this.#error}</p>
                    <pf-v6-button slot="footer" variant="secondary" @click=${() => this.#close()}>
                        ${_("Close")}
                    </pf-v6-button>
                </pf-v6-modal>`;
        }

        if (this.#methods && this.#method) {
            return html`
                <pf-v6-modal open position="top" variant="medium"
                             @close=${() => this.#cancel()}>
                    <span slot="header">${_("Switch to administrative access")}</span>
                    <pf-v6-form horizontal>
                        <pf-v6-form-group label=${_("Method")}>
                            <select id="switch-to-admin-access-bridge-select"
                                    ?disabled=${this.#busy}
                                    @change=${(e: Event) => { this.#method = (e.target as HTMLSelectElement).value }}>
                                ${this.#methods.map(m => html`
                                    <option value=${m} ?selected=${m === this.#method}>
                                        ${_(this.proxy.Methods[m].v.label.v)}
                                    </option>`)}
                            </select>
                        </pf-v6-form-group>
                    </pf-v6-form>
                    <pf-v6-button slot="footer" variant="primary" ?loading=${this.#busy} ?disabled=${this.#busy}
                        @click=${() => this.#start(this.#method as string)}>
                        ${_("Authenticate")}
                    </pf-v6-button>
                    <pf-v6-button slot="footer" variant="link" @click=${() => this.#cancel()}>
                        ${_("Cancel")}
                    </pf-v6-button>
                </pf-v6-modal>`;
        }

        return nothing;
    }
}

// --- Lock Dialog ---

@customElement('cockpit-superuser-lock')
export class SuperuserLockDialog extends LitElement {
    @property({ attribute: false }) accessor proxy!: SuperuserProxy;
    @property() accessor host: string | undefined;

    @state() accessor #error: string | null = null;

    #closeCallback: (() => void) | null = null;

    override createRenderRoot() { return this; }

    set onClose(fn: () => void) { this.#closeCallback = fn; }

    #close() { this.#closeCallback?.(); }

    #apply() {
        this.#error = null;
        this.proxy.Stop()
            .then(() => {
                const key = host_superuser_storage_key(this.host);
                if (key) window.localStorage.setItem(key, "none");
                this.#close();
            })
            .catch(err => { this.#error = err.toString() });
    }

    override render() {
        return html`
            <pf-v6-modal open position="top" variant="medium"
                         @close=${() => this.#close()}>
                <span slot="header">${_("Switch to limited access")}</span>
                <div class="pf-v6-l-stack pf-m-gutter">
                    ${this.#error ? html`<pf-v6-alert variant="danger">${this.#error}</pf-v6-alert>` : nothing}
                    <p>${_("Limited access mode restricts administrative privileges. Some parts of the web console will have reduced functionality.")}</p>
                    <p>${_("Your browser will remember your access level across sessions.")}</p>
                </div>
                <pf-v6-button slot="footer" variant="primary" @click=${() => this.#apply()}>
                    ${_("Limit access")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link" @click=${() => this.#close()}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

// --- Superuser Indicator ---

@customElement('cockpit-superuser-indicator')
export class SuperuserIndicator extends LitElement {
    @property({ attribute: false }) accessor proxy: SuperuserProxy | null = null;
    @property() accessor host = '';

    @consume({ context: dialogsContext, subscribe: true })
    accessor #dialogs!: Dialogs;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.proxy?.addEventListener("changed", () => {
            // Reset wanted state if we fail to gain admin privs
            const key = host_superuser_storage_key(this.host);
            if (key && this.proxy) {
                const want = window.localStorage.getItem(key);
                if (this.proxy.Current == "none" && this.proxy.Current != want)
                    window.localStorage.setItem(key, this.proxy.Current);
            }
            this.requestUpdate();
        });
    }

    override render() {
        if (!this.proxy || !this.proxy.valid) return nothing;

        const show = this.proxy.Current != "root" && this.proxy.Current != "init";
        if (!show) return nothing;

        const unlocked = this.proxy.Current != "none";

        return html`
            <pf-v6-button variant="link"
                class=${unlocked ? "ct-unlocked" : "ct-locked"}
                @click=${() => this.#toggle()}>
                <span class="ct-lock-wrapper">
                    ${!unlocked ? html`<pf-v6-icon icon="lock" set="fas"></pf-v6-icon>` : nothing}
                    ${unlocked ? _("Administrative access") : _("Limited access")}
                </span>
            </pf-v6-button>`;
    }

    #toggle() {
        if (!this.proxy || !this.#dialogs) return;

        const unlocked = this.proxy.Current != "none";

        if (unlocked) {
            this.#dialogs.show(html`
                <cockpit-superuser-lock
                    .proxy=${this.proxy}
                    .host=${this.host}
                    .onClose=${() => this.#dialogs.close()}>
                </cockpit-superuser-lock>`);
        } else {
            this.#dialogs.show(html`
                <cockpit-superuser-unlock
                    .proxy=${this.proxy}
                    .host=${this.host}
                    .onClose=${() => this.#dialogs.close()}>
                </cockpit-superuser-unlock>`);
        }
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-superuser-unlock': SuperuserUnlockDialog;
        'cockpit-superuser-lock': SuperuserLockDialog;
        'cockpit-superuser-indicator': SuperuserIndicator;
    }
}
