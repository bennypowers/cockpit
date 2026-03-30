/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import 'cockpit-components-modifications.css';

const _ = cockpit.gettext;

/* Dialog for showing scripts to modify system
 *
 * Enables showing shell and ansible script. Shell one is mandatory and ansible one can be omitted.
 */
@customElement('cockpit-modifications-export-dialog')
export class ModificationsExportDialog extends LitElement {
    @property() accessor shell = '';
    @property() accessor ansible = '';
    @property({ attribute: false }) accessor onClose: () => void = () => {};

    @state() accessor #activeTab: string = '';
    @state() accessor #copied = false;
    #timeoutId: ReturnType<typeof setTimeout> | null = null;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#activeTab = this.ansible ? "ansible" : "shell";
    }

    #handleSelect(tab: string) {
        this.#copied = false;
        this.#activeTab = tab;
        if (this.#timeoutId !== null) {
            clearTimeout(this.#timeoutId);
            this.#timeoutId = null;
        }
    }

    #copyToClipboard() {
        try {
            const text = (this.#activeTab === "ansible" ? this.ansible : this.shell).trim();
            navigator.clipboard.writeText(text)
                .then(() => {
                    this.#copied = true;
                    this.#timeoutId = setTimeout(() => {
                        this.#copied = false;
                        this.#timeoutId = null;
                    }, 3000);
                })
                .catch(e => console.error('Text could not be copied: ', e ? e.toString() : ""));
        } catch (error) {
            console.error('Text could not be copied: ', (error as Error).toString());
        }
    }

    override render() {
        const currentText = (this.#activeTab === "ansible" ? this.ansible : this.shell).trim();

        return html`
            <pf-v6-modal open class="automation-script-modal"
                position="top" variant="medium"
                @cancel=${(e: Event) => { e.preventDefault(); this.onClose(); }}>
                <span slot="header">${_("Automation script")}</span>

                <div class="pf-v6-c-tabs" id="script-tabs">
                    <ul class="pf-v6-c-tabs__list" role="tablist">
                        ${this.ansible
                            ? html`<li class="pf-v6-c-tabs__item ${this.#activeTab === 'ansible' ? 'pf-m-current' : ''}" role="presentation">
                                <button class="pf-v6-c-tabs__link" role="tab"
                                    aria-selected="${this.#activeTab === 'ansible'}"
                                    @click=${() => this.#handleSelect('ansible')}>
                                    <span class="pf-v6-c-tabs__item-text">${_("Ansible")}</span>
                                </button>
                            </li>`
                            : nothing}
                        <li class="pf-v6-c-tabs__item ${this.#activeTab === 'shell' ? 'pf-m-current' : ''}" role="presentation">
                            <button class="pf-v6-c-tabs__link" role="tab"
                                aria-selected="${this.#activeTab === 'shell'}"
                                @click=${() => this.#handleSelect('shell')}>
                                <span class="pf-v6-c-tabs__item-text">${_("Shell script")}</span>
                            </button>
                        </li>
                    </ul>
                </div>

                <div class="pf-v6-c-tab-content" role="tabpanel">
                    <textarea class="pf-v6-c-form-control" readonly
                        style="resize: vertical"
                        .value=${currentText}></textarea>
                    ${this.#activeTab === "ansible"
                        ? html`<div class="ansible-docs-link">
                            <pf-v6-icon icon="question-circle" set="far"></pf-v6-icon>
                            ${_("Create new task file with this content.")}
                            <a href="https://docs.ansible.com/ansible/latest/playbook_guide/playbooks_reuse_roles.html"
                                target="_blank" rel="noopener noreferrer"
                                class="pf-v6-c-button pf-m-link pf-m-inline">
                                ${_("Ansible roles documentation")}
                                <pf-v6-icon icon="external-link-alt" set="fas"></pf-v6-icon>
                            </a>
                        </div>`
                        : nothing}
                </div>

                <pf-v6-button slot="footer" variant="secondary" class="btn-clipboard"
                    @click=${() => this.#copyToClipboard()}>
                    ${this.#copied
                        ? html`<pf-v6-icon icon="check" set="fas" status="success"></pf-v6-icon>`
                        : html`<pf-v6-icon icon="copy" set="fas"></pf-v6-icon>`}
                    ${_("Copy to clipboard")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="secondary" class="btn-cancel"
                    @click=${() => this.onClose()}>
                    ${_("Close")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

/* Display list of modifications in human readable format
 *
 * Also show "View automation script" button which opens dialog in which different
 * scripts are available. With these scripts it is possible to apply the same
 * configurations to other machines.
 *
 * Pass array `entries` to show human readable messages.
 * Pass string `shell` and `ansible` with scripts.
 */
@customElement('cockpit-modifications')
export class Modifications extends LitElement {
    @property() accessor title = '';
    @property({ type: Boolean }) accessor permitted = false;
    @property({ attribute: false }) accessor entries: string[] | null = null;
    @property() accessor failed = '';
    @property() accessor shell = '';
    @property() accessor ansible = '';

    @state() accessor #showDialog = false;

    override createRenderRoot() {
        return this;
    }

    override render() {
        let emptyRow = nothing;
        let fail_message = this.permitted
            ? _("No system modifications")
            : _("The logged in user is not permitted to view system modifications");
        fail_message = this.failed || fail_message;

        if (this.entries === null) {
            emptyRow = html`
                <li class="pf-v6-c-data-list__item">
                    <div class="pf-v6-c-data-list__item-row">
                        <div class="pf-v6-c-data-list__item-content">
                            <div class="pf-v6-c-data-list__cell">${_("Loading system modifications...")}</div>
                        </div>
                    </div>
                </li>`;
        } else if (this.entries?.length === 0) {
            emptyRow = html`
                <li class="pf-v6-c-data-list__item">
                    <div class="pf-v6-c-data-list__item-row">
                        <div class="pf-v6-c-data-list__item-content">
                            <div class="pf-v6-c-data-list__cell">${fail_message}</div>
                        </div>
                    </div>
                </li>`;
        }

        const hasEntries = emptyRow === nothing;

        return html`
            ${this.#showDialog
                ? html`<cockpit-modifications-export-dialog
                    .shell=${this.shell}
                    .ansible=${this.ansible}
                    .onClose=${() => { this.#showDialog = false; }}>
                </cockpit-modifications-export-dialog>`
                : nothing}

            <div class="pf-v6-c-card pf-m-plain modifications-table">
                <div class="pf-v6-c-card__header">
                    <div class="pf-v6-c-card__title"><h2 class="pf-v6-c-card__title-text">${this.title}</h2></div>
                    ${hasEntries
                        ? html`<div class="pf-v6-c-card__actions">
                            <pf-v6-button variant="secondary"
                                @click=${() => { this.#showDialog = true; }}>
                                ${_("View automation script")}
                            </pf-v6-button>
                        </div>`
                        : nothing}
                </div>
                <div class="pf-v6-c-card__body contains-list">
                    <ul class="pf-v6-c-data-list pf-m-compact" aria-label="${this.title}" role="list">
                        ${emptyRow !== nothing
                            ? emptyRow
                            : (this.entries || []).map(entry => html`
                                <li class="pf-v6-c-data-list__item">
                                    <div class="pf-v6-c-data-list__item-row">
                                        <div class="pf-v6-c-data-list__item-content">
                                            <div class="pf-v6-c-data-list__cell">${entry}</div>
                                        </div>
                                    </div>
                                </li>`)}
                    </ul>
                </div>
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-modifications-export-dialog': ModificationsExportDialog;
        'cockpit-modifications': Modifications;
    }
}
