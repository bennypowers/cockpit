// SPDX-License-Identifier: LGPL-2.1-or-later
import cockpit from "cockpit";
import 'cockpit-dark-theme'; // once per page
import '../lib/patternfly/patternfly-6-cockpit.scss';

import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { createRef, ref, type Ref } from 'lit/directives/ref.js';
import { fsinfo } from "cockpit/fsinfo";

import "./terminal.scss";
import "../lib/cockpit-components-terminal.js";
import "../lib/cockpit-components-empty-state.js";

const _ = cockpit.gettext;

cockpit.translate();

@customElement('user-terminal')
class UserTerminal extends LitElement {
    @state() accessor #title = 'Terminal';
    @state() accessor #theme = 'black-theme';
    @state() accessor #size = 16;
    @state() accessor #changePathBusy = false;
    @state() accessor #pathError: string | null = null;
    @state() accessor #pid: number | null = null;
    @state() accessor #user: any = null;
    @state() accessor #channel: any = null;

    #terminalRef: Ref = createRef();
    #resetButtonRef: Ref<HTMLButtonElement> = createRef();
    #webglAvailable = false;

    minSize = 6;
    maxSize = 40;

    override createRenderRoot() { return this; }

    constructor() {
        super();
        let theme = localStorage.getItem('terminal:theme');
        let size = localStorage.getItem('terminal:font-size');
        if (theme === null || theme === "") {
            theme = document.cookie.replace(/(?:(?:^|.*;\s*)theme_cookie\s*=\s*([^;]*).*$)|^.*$/, "$1");
            if (theme !== "") { localStorage.setItem('terminal:theme', theme); this.#invalidateCookie("theme_cookie"); }
        }
        if (size === null || size === "") {
            size = document.cookie.replace(/(?:(?:^|.*;\s*)size_cookie\s*=\s*([^;]*).*$)|^.*$/, "$1");
            if (size !== "") { localStorage.setItem('terminal:font-size', size); this.#invalidateCookie("size_cookie"); }
        }
        this.#webglAvailable = !!document.createElement("canvas").getContext("webgl2");
        this.#theme = theme || "black-theme";
        this.#size = parseInt(size || '16') || 16;
    }

    #createChannel(user: any, dir?: string) {
        const ch = cockpit.channel({
            payload: "stream",
            spawn: [user.shell || "/bin/bash"],
            environ: ["TERM=xterm-256color"],
            directory: dir || user.home || "/",
            pty: true, binary: true,
        });
        ch.addEventListener("ready", (_: any, msg: any) => { this.#pid = msg.pid });
        ch.addEventListener("close", () => { this.#pid = null });
        return ch;
    }

    override async connectedCallback() {
        super.connectedCallback();
        cockpit.addEventListener("locationchanged", () => this.#onNavigate());

        let dir;
        if ((cockpit.location.options as any).path) {
            const validPath = await this.#readyPath();
            if (validPath) dir = (cockpit.location.options as any).path;
        }
        const user = await cockpit.user();
        this.#user = user;
        this.#channel = this.#createChannel(user, dir);
        document.body.removeAttribute("hidden");
    }

    #invalidateCookie(key: string) {
        document.cookie = key + "=''; path=/; Max-Age=0;";
    }

    async #onNavigate() {
        this.#pathError = null;
        this.#changePathBusy = false;
        if (!(cockpit.location.options as any).path) return;
        const changeNow = await this.#readyPath();
        if (changeNow) {
            const user = await cockpit.user();
            this.#channel = this.#createChannel(user, (cockpit.location.options as any).path);
        }
    }

    async #readyPath(): Promise<boolean> {
        try {
            const info = await fsinfo(String((cockpit.location.options as any).path), ['type']);
            if (info.type !== "dir") { this.#pathError = cockpit.format(_("$0 is not a directory"), (cockpit.location.options as any).path); return false; }
        } catch { this.#pathError = cockpit.format(_("$0 does not exist"), (cockpit.location.options as any).path); return false; }
        if (this.#pid !== null) {
            const command = "grep -qr '^PPid:[[:space:]]*" + this.#pid + "$' /proc/*/status";
            try { await cockpit.script(command, [], { err: "message" }); this.#changePathBusy = true; return false; }
            catch { return true; }
        }
        return true;
    }

    #forceChangeDirectory() {
        this.#channel = this.#createChannel(this.#user!, (cockpit.location.options as any).path);
        this.#changePathBusy = false;
    }

    #dismiss() {
        this.#pathError = null;
        this.#changePathBusy = false;
        cockpit.location.replace("");
    }

    override render() {
        const terminal = this.#channel
            ? html`<cockpit-terminal ${ref(this.#terminalRef)}
                    .channel=${this.#channel}
                    .theme=${this.#theme}
                    .fontSize=${this.#size}
                    parentId="cockpit-terminal"
                    @title-changed=${(e: CustomEvent) => { this.#title = e.detail }}>`
            : html`<span>Loading...</span>`;

        return html`
            <div class="pf-v6-c-page pf-m-no-sidebar">
                <section class="pf-v6-c-page__main-section" style="box-shadow:var(--pf-v6-global--BoxShadow--sm-bottom)">
                    <div class="terminal-group">
                        <code class="terminal-title">${this.#title}</code>
                        <div class="pf-v6-c-toolbar" id="toolbar">
                            <div class="pf-v6-c-toolbar__content">
                                <div class="pf-v6-c-toolbar__group">
                                    <div class="pf-v6-c-toolbar__item" id="size-select">${_("Font size")}</div>
                                    <div class="pf-v6-c-toolbar__item">
                                        <div class="pf-v6-c-number-input font-size">
                                            <button class="pf-v6-c-button pf-m-control" aria-label=${_("Decrease by one")}
                                                ?disabled=${this.#size <= this.minSize}
                                                @click=${() => { this.#size--; localStorage.setItem('terminal:font-size', String(this.#size)) }}>
                                                <pf-v6-icon icon="minus" set="fas"></pf-v6-icon>
                                            </button>
                                            <input class="pf-v6-c-form-control" type="number" .value=${String(this.#size)} aria-label=${_("Font size")}
                                                min=${this.minSize} max=${this.maxSize} style="width:4ch" readonly />
                                            <button class="pf-v6-c-button pf-m-control" aria-label=${_("Increase by one")}
                                                ?disabled=${this.#size >= this.maxSize}
                                                @click=${() => { this.#size++; localStorage.setItem('terminal:font-size', String(this.#size)) }}>
                                                <pf-v6-icon icon="plus" set="fas"></pf-v6-icon>
                                            </button>
                                        </div>
                                    </div>
                                </div>
                                <div class="pf-v6-c-toolbar__group">
                                    <div class="pf-v6-c-toolbar__item" id="theme-select">${_("Appearance")}</div>
                                    <div class="pf-v6-c-toolbar__item">
                                        <select class="pf-v6-c-form-control" aria-labelledby="theme-select"
                                            .value=${this.#theme}
                                            @change=${(e: Event) => { this.#theme = (e.target as HTMLSelectElement).value; localStorage.setItem('terminal:theme', this.#theme) }}>
                                            <option value="black-theme">${_("Black")}</option>
                                            <option value="dark-theme">${_("Dark")}</option>
                                            <option value="light-theme">${_("Light")}</option>
                                            <option value="white-theme">${_("White")}</option>
                                        </select>
                                    </div>
                                </div>
                                <div class="pf-v6-c-toolbar__item">
                                    <button ${ref(this.#resetButtonRef)} ?disabled=${!this.#webglAvailable}
                                        class="pf-v6-c-button pf-m-secondary terminal-reset"
                                        @click=${(event: MouseEvent) => this.#onResetClick(event)}>${_("Reset")}</button>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>
                <section class="pf-v6-c-page__main-section console-ct-container" style="flex:1;padding:0">
                    <div class="ct-terminal-dir-alert">
                        ${this.#pathError
                            ? html`<pf-v6-alert inline variant="warning">
                                <span slot="header">${_("Unable to open directory")}</span>
                                <p>${this.#pathError}</p>
                                <span slot="action"><pf-v6-button variant="plain" @click=${() => this.#dismiss()}><pf-v6-icon icon="times" set="fas"></pf-v6-icon></pf-v6-button></span>
                            </pf-v6-alert>`
                            : nothing}
                        ${this.#changePathBusy
                            ? html`<pf-v6-alert inline variant="danger">
                                <span slot="header">${_("Running process prevents directory change")}</span>
                                ${_("Changing the directory will forcefully stop the currently running process. The process can also be stopped manually in the terminal before continuing.")}
                                <span slot="action">
                                    <pf-v6-button variant="danger" size="sm" @click=${() => this.#forceChangeDirectory()}>${_("Change directory")}</pf-v6-button>
                                    <pf-v6-button variant="link" @click=${() => this.#dismiss()}>${_("Cancel")}</pf-v6-button>
                                    <pf-v6-button variant="plain" @click=${() => { this.#changePathBusy = false }}><pf-v6-icon icon="times" set="fas"></pf-v6-icon></pf-v6-button>
                                </span>
                            </pf-v6-alert>`
                            : nothing}
                    </div>
                    ${this.#webglAvailable
                        ? html`<div class=${"terminal-body " + this.#theme} id="cockpit-terminal">${terminal}</div>`
                        : html`<cockpit-empty-state title=${_("Terminal not available")}>${_("This browser does not support WebGL2.")}</cockpit-empty-state>`}
                </section>
            </div>`;
    }

    #onResetClick(event: MouseEvent) {
        if (event.button !== 0) return;
        if (!this.#channel?.valid && this.#user)
            this.#channel = this.#createChannel(this.#user);
        else
            (this.#terminalRef.value as any)?.reset?.();
        this.#resetButtonRef.value?.blur();
        (this.#terminalRef.value as any)?.focus?.();
    }
}

declare global { interface HTMLElementTagNameMap { 'user-terminal': UserTerminal; } }
