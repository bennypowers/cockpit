/*
 * Copyright (C) 2025 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";

import '../lib/patternfly/patternfly-6-cockpit.scss';

import { TerminalState, type CockpitTerminal } from 'cockpit-components-terminal.ts';
import 'cockpit-components-terminal.ts';

import 'cockpit-dark-theme'; // once per page
import 'page.scss';

function create_channel() {
    return cockpit.channel({
        payload: "stream",
        spawn: ["/bin/bash"],
        environ: [
            "TERM=xterm-256color",
        ],
        directory: "/",
        pty: true,
    });
}

function create_states(n: number): TerminalState[] {
    const states = [];
    for (let i = 0; i < n; i++)
        states.push(new TerminalState(create_channel()));
    return states;
}

function close_states(states: TerminalState[]) {
    states.forEach(s => s.close());
}

@customElement('playground-tabbed-terminal')
export class TabbedTerminal extends LitElement {
    @state() accessor #tab = 0;
    #states: TerminalState[] = [];
    #num_terminals = 4;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#states = create_states(this.#num_terminals);
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        close_states(this.#states);
    }

    override render() {
        const toggles = [];
        for (let i = 0; i < this.#num_terminals; i++) {
            const t = i;
            toggles.push(html`
                <button class="pf-v6-c-toggle-group__button ${this.#tab === t ? 'pf-m-selected' : ''}"
                    @click=${() => { this.#tab = t }}>
                    <span class="pf-v6-c-toggle-group__text">Terminal ${t + 1}</span>
                </button>`);
        }

        return html`
            <section class="pf-v6-c-page__main-section pf-m-fill" style="display:flex;flex-direction:column">
                <div class="pf-v6-l-split">
                    <div class="pf-v6-l-split__item">
                        <div class="pf-v6-c-toggle-group">
                            ${toggles}
                        </div>
                    </div>
                    <div class="pf-v6-l-split__item pf-m-fill"></div>
                    <div class="pf-v6-l-split__item">
                        <pf-v6-button variant="secondary"
                            @click=${() => this.#states[this.#tab].resetChannel(create_channel())}>
                            Reset
                        </pf-v6-button>
                    </div>
                </div>
                <div id="terminal" style="height:100%">
                    <cockpit-terminal
                        parentId="terminal"
                        .terminalState=${this.#states[this.#tab]}
                        .cols=${80}
                        .rows=${40}>
                    </cockpit-terminal>
                </div>
            </section>`;
    }
}

@customElement('playground-terminal-demo')
export class TerminalDemo extends LitElement {
    @state() accessor #showTerminal = true;

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <div class="pf-v6-c-page pf-m-no-sidebar" style="height:100%">
                <section class="pf-v6-c-page__main-section">
                    <div class="pf-v6-c-switch">
                        <input class="pf-v6-c-switch__input" type="checkbox" id="show-terminals-switch"
                            .checked=${this.#showTerminal}
                            @change=${(e: Event) => { this.#showTerminal = (e.target as HTMLInputElement).checked }} />
                        <label class="pf-v6-c-switch__label" for="show-terminals-switch">Show terminals</label>
                    </div>
                </section>
                ${this.#showTerminal ? html`<playground-tabbed-terminal></playground-tabbed-terminal>` : nothing}
            </div>`;
    }
}

document.addEventListener("DOMContentLoaded", function() {
    cockpit.transport.wait(function() {
        const app = document.getElementById('app')!;
        app.innerHTML = '';
        app.appendChild(document.createElement('playground-terminal-demo'));
    });
});

declare global {
    interface HTMLElementTagNameMap {
        'playground-tabbed-terminal': TabbedTerminal;
        'playground-terminal-demo': TerminalDemo;
    }
}
