/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import { DialogResult } from "dialogs.js";
import { ShellState } from "./state";

const _ = cockpit.gettext;

interface PageEntry {
    frame: any;
    active: boolean;
    selected: boolean;
    displayName: string;
}

@customElement('cockpit-active-pages-dialog')
export class ActivePagesDialog extends LitElement {
    @property({ attribute: false }) accessor dialogResult!: DialogResult<void>;
    @property({ attribute: false }) accessor state!: ShellState;
    @state() accessor #pages: PageEntry[] = [];

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#pages = this.#getPages();
    }

    #getPages(): PageEntry[] {
        const result: PageEntry[] = [];
        for (const frame of Object.values(this.state.frames)) {
            if (frame.url) {
                const active = (frame == this.state.current_frame ||
                                this.state.most_recent_path_for_host(frame.host) == frame.path);
                result.push({
                    frame,
                    active,
                    selected: active,
                    displayName: frame.host === "localhost" ? "/" + frame.path : frame.host + ":/" + frame.path,
                });
            }
        }
        result.sort((a, b) =>
            (a.active ? -2 : 0) + (b.active ? 2 : 0) +
            (a.displayName < b.displayName ? -1 : 0) + (b.displayName < a.displayName ? 1 : 0)
        );
        return result;
    }

    #onRemove() {
        this.#pages.forEach(element => {
            if (element.selected)
                this.state.remove_frame(element.frame.name);
        });
        this.dialogResult.resolve();
    }

    override render() {
        return html`
            <pf-v6-modal open position="top" variant="small" id="active-pages-dialog"
                         @close=${() => this.dialogResult.resolve()}>
                <span slot="header">${_("Active pages")}</span>
                <ul>
                    ${this.#pages.map((page, i) => html`
                        <li>
                            <label>
                                <input type="checkbox" ?checked=${page.selected}
                                    @change=${(e: Event) => {
                                        const pages = [...this.#pages];
                                        pages[i] = { ...pages[i], selected: (e.target as HTMLInputElement).checked };
                                        this.#pages = pages;
                                    }} />
                                ${page.displayName}
                                ${page.active ? html` <pf-v6-label color="blue">${_("active")}</pf-v6-label>` : ''}
                            </label>
                        </li>
                    `)}
                </ul>
                ${this.#pages.length === 0 ? html`<p>${_("There are currently no active pages")}</p>` : ''}
                <pf-v6-button slot="footer" variant="primary" @click=${() => this.#onRemove()}>${_("Close selected pages")}</pf-v6-button>
                <pf-v6-button slot="footer" variant="link" @click=${() => this.dialogResult.resolve()}>${_("Cancel")}</pf-v6-button>
            </pf-v6-modal>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-active-pages-dialog': ActivePagesDialog;
    }
}
