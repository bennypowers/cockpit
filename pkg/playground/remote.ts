// SPDX-License-Identifier: LGPL-2.1-or-later
import { LitElement, html } from "lit";
import { customElement, state } from "lit/decorators.js";
import { consume } from "@lit/context";

import cockpit from "cockpit";
import { type Dialogs, dialogsContext } from "dialogs.ts";
import { connect_host } from "cockpit-connect-ssh.ts";

import 'page.scss';

@customElement('playground-remote-page')
export class RemotePage extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #host = "127.0.0.1";
    @state() accessor #user = "";
    @state() accessor #command = "hostname";
    @state() accessor #output = "";
    @state() accessor #error = "";

    override createRenderRoot() {
        return this;
    }

    async #onGo() {
        this.#output = "";
        this.#error = "";
        try {
            await connect_host(this.dialogs, this.#host, this.#user);
            const out = await cockpit.script(this.#command, [], { host: this.#host, user: this.#user || undefined });
            this.#output = out.trim();
        } catch (ex) {
            this.#error = JSON.stringify(ex);
        }
    }

    override render() {
        return html`
            <div class="pf-v6-c-page pf-m-no-sidebar">
                <form class="pf-v6-c-form pf-m-horizontal">
                    <div class="pf-v6-c-form__group">
                        <div class="pf-v6-c-form__group-label">
                            <label class="pf-v6-c-form__label" for="host">
                                <span class="pf-v6-c-form__label-text pf-m-required">Host</span>
                            </label>
                        </div>
                        <div class="pf-v6-c-form__group-control">
                            <input class="pf-v6-c-form-control" type="text" id="host" required
                                .value=${this.#host}
                                @input=${(e: Event) => { this.#host = (e.target as HTMLInputElement).value }} />
                        </div>
                    </div>
                    <div class="pf-v6-c-form__group">
                        <div class="pf-v6-c-form__group-label">
                            <label class="pf-v6-c-form__label" for="user">
                                <span class="pf-v6-c-form__label-text">User</span>
                            </label>
                        </div>
                        <div class="pf-v6-c-form__group-control">
                            <input class="pf-v6-c-form-control" type="text" id="user" required
                                .value=${this.#user}
                                @input=${(e: Event) => { this.#user = (e.target as HTMLInputElement).value }} />
                        </div>
                    </div>
                    <div class="pf-v6-c-form__group">
                        <div class="pf-v6-c-form__group-label">
                            <label class="pf-v6-c-form__label" for="command">
                                <span class="pf-v6-c-form__label-text pf-m-required">Command</span>
                            </label>
                        </div>
                        <div class="pf-v6-c-form__group-control">
                            <input class="pf-v6-c-form-control" type="text" id="command" required
                                .value=${this.#command}
                                @input=${(e: Event) => { this.#command = (e.target as HTMLInputElement).value }} />
                        </div>
                    </div>
                    <pf-v6-button @click=${() => this.#onGo()}>Go</pf-v6-button>
                </form>

                <label for="output" class="control-label">Output:</label>
                <pre id="output">${this.#output}</pre>
                <label for="error" class="control-label">Error:</label>
                <span id="error">${this.#error}</span>
            </div>`;
    }
}

document.addEventListener("DOMContentLoaded", () => {
    cockpit.translate();
    const app = document.getElementById("app")!;
    app.innerHTML = '<cockpit-dialogs><playground-remote-page></playground-remote-page></cockpit-dialogs>';
    // signal tests that we are ready
    cockpit.transport.wait(() => true);
});

declare global {
    interface HTMLElementTagNameMap {
        'playground-remote-page': RemotePage;
    }
}
