/*
 * Copyright (C) 2016 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal as Term } from "@xterm/xterm";

import "cockpit-components-context-menu";
import "console.css";

const _ = cockpit.gettext;

const theme_core = {
    yellow: "#b58900",
    brightRed: "#cb4b16",
    red: "#dc322f",
    magenta: "#d33682",
    brightMagenta: "#6c71c4",
    blue: "#268bd2",
    cyan: "#2aa198",
    green: "#859900"
};

const themes = {
    "black-theme": {
        background: "#000000",
        foreground: "#ffffff"
    },
    "dark-theme": Object.assign({}, theme_core, {
        background: "#002b36",
        foreground: "#fdf6e3",
        cursor: "#eee8d5",
        selection: "#ffffff77",
        brightBlack: "#002b36",
        black: "#073642",
        brightGreen: "#586e75",
        brightYellow: "#657b83",
        brightBlue: "#839496",
        brightCyan: "#93a1a1",
        white: "#eee8d5",
        brightWhite: "#fdf6e3"
    }),
    "light-theme": Object.assign({}, theme_core, {
        background: "#fdf6e3",
        foreground: "#002b36",
        cursor: "#073642",
        selection: "#00000044",
        brightWhite: "#002b36",
        white: "#073642",
        brightCyan: "#586e75",
        brightBlue: "#657b83",
        brightYellow: "#839496",
        brightGreen: "#93a1a1",
        black: "#eee8d5",
        brightBlack: "#fdf6e3"
    }),
    "white-theme": {
        background: "#ffffff",
        foreground: "#000000",
        selection: "#00000044",
        cursor: "#000000",
    },
};

export type TerminalTheme = keyof typeof themes;

/*
 * A terminal component that communicates over a cockpit channel.
 *
 * The state of a terminal component can be managed separately from it.
 * This allows a terminal to stay alive and keep its content while
 * it is not actually part of the DOM.
 *
 * This is done by creating a TerminalState object for the channel,
 * and then passing this object into the terminal component via the
 * "terminalState" property. You can dispose of the TerminalState
 * object by calling its close() method, which also closes the channel.
 *
 * If you don't need to keep a terminal alive while it is not part of
 * the DOM, you can pass the channel directly via the "channel" property.
 * The terminal will maintain an internal TerminalState wrapper.
 *
 * The "terminalState" and "channel" properties are mutually exclusive.
 *
 * The size of the terminal can be set with the 'rows' and 'cols'
 * properties. If not given, the terminal will fill its container.
 *
 * If the 'onTitleChanged' callback property is set, it will be called
 * whenever the title of the terminal changes.
 *
 * Call focus() on the element to set input focus, or reset() to clear it.
 *
 * Set the theme via the 'theme' property.
 */

export class TerminalState {
    terminal: Term;
    wrapper_element: HTMLDivElement;
    channel: cockpit.Channel<string>;

    constructor(channel: cockpit.Channel<string>) {
        this.terminal = new Term({
            cols: 80,
            rows: 1,
            cursorBlink: true,
            fontSize: 16,
            fontFamily: 'Menlo, Monaco, Consolas, monospace',
            screenReaderMode: true,
        });
        this.terminal.loadAddon(new WebglAddon());
        this.wrapper_element = document.createElement("div");
        this.channel = channel;
        this.#connectChannel(channel);
    }

    #connectChannel(channel: cockpit.Channel<string>) {
        channel.addEventListener('message', (_event, data) => {
            this.terminal.write(data);
        });

        this.terminal.onData(data => {
            if (channel.valid) {
                /* HACK: Ctrl+Space (and possibly other characters) is a
                 * disaster. See
                 * https://github.com/cockpit-project/cockpit/issues/21213 */
                if (data === '\x00') {
                    console.log("terminal: ignoring invalid input", data);
                    return;
                }
                channel.send(data);
            }
        });

        channel.addEventListener('close', (_event, options) => {
            const term = this.terminal;
            term.write('\x1b[31m' + (options.problem || 'disconnected') + '\x1b[m\r\n');
            term.refresh(term.rows, term.rows);
        });
    }

    resetChannel(channel: cockpit.Channel<string>) {
        this.channel.close();
        this.terminal.reset();
        this.channel = channel;
        this.#connectChannel(channel);
    }

    close() {
        this.channel.close();
        this.terminal.dispose();
    }
}

@customElement('cockpit-terminal')
export class CockpitTerminal extends LitElement {
    @property() accessor parentId = '';
    @property({ attribute: false }) accessor terminalState: TerminalState | undefined;
    @property({ attribute: false }) accessor channel: cockpit.Channel<string> | undefined;
    @property({ attribute: false }) accessor onTitleChanged: ((title: string) => void) | undefined;
    @property({ type: Number }) accessor fontSize: number | undefined;
    @property({ type: Number }) accessor rows: number | undefined;
    @property({ type: Number }) accessor cols: number | undefined;
    @property() accessor theme: TerminalTheme = 'black-theme';

    @state() accessor #showPastingModal = false;
    @state() accessor #internalCols = 80;
    @state() accessor #internalRows = 24;

    #terminalStateInternal: TerminalState | null = null;
    #terminalRef: HTMLDivElement | null = null;
    #prevState: TerminalState | null = null;
    #prevChannel: cockpit.Channel<string> | undefined;
    #prevFontSize: number | undefined;
    #prevTheme: TerminalTheme | undefined;

    override createRenderRoot() {
        return this;
    }

    get #activeState(): TerminalState {
        if (this.terminalState) {
            return this.terminalState;
        }
        if (!this.#terminalStateInternal && this.channel) {
            this.#terminalStateInternal = new TerminalState(this.channel);
        }
        return this.#terminalStateInternal!;
    }

    get #terminal(): Term {
        return this.#activeState.terminal;
    }

    #mountTerminal(termState: TerminalState) {
        if (!this.#terminalRef) return;
        this.#terminalRef.appendChild(termState.wrapper_element);
        termState.terminal.open(termState.wrapper_element);

        if (this.fontSize)
            termState.terminal.options.fontSize = this.fontSize;

        if (this.cols && this.rows)
            this.#resizeTerminal(this.cols, this.rows);

        this.#setTerminalTheme(this.theme);
        termState.terminal.focus();

        if (this.onTitleChanged)
            termState.terminal.onTitleChange(this.onTitleChanged);
    }

    #unmountTerminal(termState: TerminalState) {
        if (this.#terminalRef?.contains(termState.wrapper_element))
            this.#terminalRef.removeChild(termState.wrapper_element);
        // Shrink so it won't cause its new container to grow when reattached
        if (!this.rows)
            this.#resizeTerminal(80, 1);
    }

    #resizeTerminal(cols: number, rows: number) {
        const termState = this.#activeState;
        termState.terminal.resize(cols, rows);
        if (termState.channel) {
            termState.channel.control({
                window: { rows, cols }
            } as cockpit.JsonObject as cockpit.ControlMessage);
        }
    }

    #calculateDimensions(): { rows: number; cols: number } {
        const term = this.#terminal;
        const padding = 10;
        // @ts-expect-error: accessing internals
        const core = term._core;
        const realHeight = core._renderService.dimensions.css.cell.height;
        const realWidth = core._renderService.dimensions.css.cell.width;
        const parentHeight = this.#terminalRef?.parentElement?.clientHeight;
        const parentWidth = this.#terminalRef?.parentElement?.clientWidth;
        if (realHeight && realWidth && realWidth !== 0 && realHeight !== 0 && parentHeight && parentWidth)
            return {
                rows: Math.max(Math.floor((parentHeight - padding) / realHeight), 1),
                cols: Math.max(Math.floor((parentWidth - padding - 12) / realWidth), 1)
            };
        return { rows: this.#internalRows, cols: this.#internalCols };
    }

    #onWindowResize = () => {
        const dims = this.#calculateDimensions();
        if (dims.cols !== this.#internalCols || dims.rows !== this.#internalRows) {
            this.#internalCols = dims.cols;
            this.#internalRows = dims.rows;
            this.#resizeTerminal(this.#internalCols, this.#internalRows);
        }
    };

    #setTerminalTheme(theme: TerminalTheme) {
        this.#terminal.options.theme = themes[theme];
    }

    #onBeforeUnload(event: Event) {
        event.preventDefault();
        event.returnValue = true;
    }

    #onFocusIn = () => {
        window.addEventListener('beforeunload', this.#onBeforeUnload);
    };

    #onFocusOut = () => {
        window.removeEventListener('beforeunload', this.#onBeforeUnload);
    };

    #setText() {
        try {
            navigator.clipboard.readText()
                .then(text => this.#activeState.channel?.send(text))
                .catch(() => { this.#showPastingModal = true })
                .finally(() => this.#terminal.focus());
        } catch {
            this.#showPastingModal = true;
        }
    }

    #getText() {
        try {
            navigator.clipboard.writeText(this.#terminal.getSelection())
                .catch(e => console.error('Text could not be copied, use Ctrl+Insert ', e ? e.toString() : ""))
                .finally(() => this.#terminal.focus());
        } catch (error) {
            console.error('Text could not be copied, use Ctrl+Insert:', String(error));
        }
    }

    reset() {
        this.#terminal.reset();
        this.#activeState.channel?.send(String.fromCharCode(12));
    }

    override focus() {
        this.#terminal?.focus();
    }

    override connectedCallback() {
        super.connectedCallback();
        if (!this.rows)
            window.addEventListener('resize', this.#onWindowResize);
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        window.removeEventListener('resize', this.#onWindowResize);
        this.#onFocusOut();
        if (this.#activeState)
            this.#unmountTerminal(this.#activeState);
        if (!this.terminalState && this.#terminalStateInternal) {
            this.#terminalStateInternal.close();
            this.#terminalStateInternal = null;
        }
    }

    override firstUpdated() {
        this.#terminalRef = this.querySelector<HTMLDivElement>('.console-ct');
        if (this.#activeState) {
            this.#mountTerminal(this.#activeState);
            this.#prevState = this.terminalState ?? null;
            this.#prevChannel = this.channel;
            this.#prevFontSize = this.fontSize;
            this.#prevTheme = this.theme;

            if (!this.rows)
                this.#onWindowResize();
        }
    }

    override updated() {
        // Handle terminalState change
        if (this.terminalState && this.#prevState !== this.terminalState) {
            if (this.#prevState)
                this.#unmountTerminal(this.#prevState);
            this.#terminalRef = this.querySelector<HTMLDivElement>('.console-ct');
            this.#mountTerminal(this.terminalState);
            if (!this.cols || !this.rows)
                this.#resizeTerminal(this.#internalCols, this.#internalRows);
            this.#prevState = this.terminalState;
        }

        // Handle channel change
        if (this.channel && this.#prevChannel !== this.channel && !this.terminalState) {
            this.#activeState.resetChannel(this.channel);
            if (!this.cols || !this.rows)
                this.#resizeTerminal(this.#internalCols, this.#internalRows);
            this.#prevChannel = this.channel;
        }

        // Handle fontSize change
        if (this.fontSize && this.#prevFontSize !== this.fontSize) {
            this.#terminal.options.fontSize = this.fontSize;
            const dims = this.#calculateDimensions();
            if (dims.cols !== this.#internalCols || dims.rows !== this.#internalRows) {
                this.#onWindowResize();
            } else {
                this.#resizeTerminal(dims.cols - 1, dims.rows);
            }
            this.#prevFontSize = this.fontSize;
        }

        // Handle theme change
        if (this.theme && this.#prevTheme !== this.theme) {
            this.#setTerminalTheme(this.theme);
            this.#prevTheme = this.theme;
        }

        this.#terminal?.focus();
    }

    override render() {
        return html`
            ${this.#showPastingModal
                ? html`
                    <div class="pf-v6-c-modal-box pf-m-sm" role="dialog" aria-modal="true"
                         style="position: fixed; top: 50px; left: 50%; transform: translateX(-50%); z-index: 9999;">
                        <div class="pf-v6-c-modal-box__header">
                            <h1 class="pf-v6-c-modal-box__title">${_("Paste error")}</h1>
                        </div>
                        <div class="pf-v6-c-modal-box__body">
                            ${_("Your browser does not allow paste from the context menu. You can use Shift+Insert.")}
                        </div>
                        <footer class="pf-v6-c-modal-box__footer">
                            <button class="pf-v6-c-button pf-m-secondary" type="button"
                                    @click=${() => { this.#showPastingModal = false }}>
                                ${_("Close")}
                            </button>
                        </footer>
                    </div>
                    <div class="pf-v6-c-backdrop" style="position: fixed; inset: 0; z-index: 9998;"
                         @click=${() => { this.#showPastingModal = false }}></div>`
                : nothing}
            <div class="console-ct"
                 @focusin=${this.#onFocusIn}
                 @focusout=${this.#onFocusOut}></div>
            <cockpit-context-menu parentId=${this.parentId}>
                <li class="pf-v6-c-menu__list-item contextMenuOption"
                    @click=${() => this.#getText()}>
                    <button class="pf-v6-c-menu__item" type="button">
                        <span class="pf-v6-c-menu__item-main">
                            <span class="contextMenuName">${_("Copy")}</span>
                            <span class="contextMenuShortcut">${_("Ctrl+Insert")}</span>
                        </span>
                    </button>
                </li>
                <li class="pf-v6-c-menu__list-item contextMenuOption"
                    @click=${() => this.#setText()}>
                    <button class="pf-v6-c-menu__item" type="button">
                        <span class="pf-v6-c-menu__item-main">
                            <span class="contextMenuName">${_("Paste")}</span>
                            <span class="contextMenuShortcut">${_("Shift+Insert")}</span>
                        </span>
                    </button>
                </li>
            </cockpit-context-menu>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-terminal': CockpitTerminal;
    }
}
