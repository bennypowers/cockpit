/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import * as credentials from "credentials";
import { DialogResult } from "dialogs.js";

import "./credentials.scss";

const _ = cockpit.gettext;

@customElement('cockpit-credentials-modal')
export class CredentialsModal extends LitElement {
    @property({ attribute: false }) accessor dialogResult!: DialogResult<void>;

    @state() accessor #keys: credentials.Keys | null = null;
    @state() accessor #dialogError = '';
    @state() accessor #unlockKeyName = '';
    @state() accessor #unlockPassword = '';
    @state() accessor #addNewKey = false;
    @state() accessor #newKeyPath = '';
    @state() accessor #newKeyPathError = '';
    @state() accessor #addNewKeyLoading = false;
    @state() accessor #expandedKey: string | null = null;
    @state() accessor #expandedTab = 0;
    // Password change state
    @state() accessor #oldPassword = '';
    @state() accessor #newPassword = '';
    @state() accessor #confirmPassword = '';
    @state() accessor #changePasswordStatus: 'idle' | 'loading' | 'success' | 'error' = 'idle';

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#keys = credentials.keys_instance();
        this.#keys.addEventListener("changed", () => this.requestUpdate());
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        this.#keys?.close();
        this.#keys = null;
    }

    #onToggleKey(id: string, enable: boolean) {
        if (!this.#keys) return;
        const key = this.#keys.items[id];
        if (!key || !key.name) return;

        if (enable && !key.loaded) {
            this.#unlockKeyName = key.name;
            this.#unlockPassword = '';
        } else if (!enable && key.loaded) {
            this.#keys.unload(key).catch((ex: any) => { this.#dialogError = ex.message });
        }
    }

    #unlockKey() {
        if (!this.#keys || !this.#unlockKeyName) return;
        this.#keys.load(this.#unlockKeyName, this.#unlockPassword)
            .then(() => { this.#unlockKeyName = ''; this.#unlockPassword = '' })
            .catch((ex: any) => { this.#dialogError = ex.message });
    }

    #addCustomKey() {
        if (!this.#keys || !this.#newKeyPath) return;
        this.#addNewKeyLoading = true;
        this.#keys.load(this.#newKeyPath, "")
            .then(() => { this.#addNewKey = false; this.#newKeyPath = '' })
            .catch((ex: any) => {
                if (!(ex instanceof credentials.KeyLoadError) || !ex.sent_password)
                    this.#newKeyPathError = ex.message;
                else {
                    this.#unlockKeyName = this.#newKeyPath;
                    this.#addNewKey = false;
                }
            })
            .finally(() => { this.#addNewKeyLoading = false });
    }

    #changePassword(keyName: string) {
        if (!this.#keys) return;
        if (this.#newPassword !== this.#confirmPassword) {
            this.#dialogError = _("Passwords do not match");
            return;
        }
        this.#changePasswordStatus = 'loading';
        this.#dialogError = '';
        this.#keys.change(keyName, this.#oldPassword, this.#newPassword)
            .then(() => {
                this.#oldPassword = '';
                this.#newPassword = '';
                this.#confirmPassword = '';
                this.#changePasswordStatus = 'success';
            })
            .catch((ex: any) => {
                this.#dialogError = ex.message;
                this.#changePasswordStatus = 'error';
            });
    }

    #renderKeyDetails(key: credentials.Key) {
        return html`
            <dl class="pf-v6-c-description-list pf-m-horizontal">
                <div class="pf-v6-c-description-list__group">
                    <dt class="pf-v6-c-description-list__term">${_("Comment")}</dt>
                    <dd class="pf-v6-c-description-list__description" data-name="comment">${key.comment}</dd>
                </div>
                <div class="pf-v6-c-description-list__group">
                    <dt class="pf-v6-c-description-list__term">${_("Type")}</dt>
                    <dd class="pf-v6-c-description-list__description" data-name="type">${key.type}</dd>
                </div>
                <div class="pf-v6-c-description-list__group">
                    <dt class="pf-v6-c-description-list__term">${_("Fingerprint")}</dt>
                    <dd class="pf-v6-c-description-list__description" data-name="fingerprint">${key.fingerprint}</dd>
                </div>
            </dl>`;
    }

    #renderKeyPublic(key: credentials.Key) {
        return html`
            <pre class="pf-v6-c-clipboard-copy__text" style="white-space: pre-wrap; word-break: break-all">
${key.data?.trim()}</pre>`;
    }

    #renderKeyPassword(key: credentials.Key) {
        return html`
            <pf-v6-form horizontal @submit=${(e: Event) => { e.preventDefault(); this.#changePassword(key.name!) }}>
                ${this.#changePasswordStatus === 'success' ? html`
                    <small class="pf-v6-c-helper-text__item pf-m-success">${_("Password changed successfully")}</small>
                ` : nothing}
                <pf-v6-form-group label=${_("Password")}>
                    <pf-v6-text-input type="password" .value=${this.#oldPassword}
                        @input=${(e: InputEvent) => { this.#oldPassword = (e.target as HTMLInputElement).value }}>
                    </pf-v6-text-input>
                </pf-v6-form-group>
                <pf-v6-form-group label=${_("New password")}>
                    <pf-v6-text-input type="password" .value=${this.#newPassword}
                        @input=${(e: InputEvent) => { this.#newPassword = (e.target as HTMLInputElement).value }}>
                    </pf-v6-text-input>
                </pf-v6-form-group>
                <pf-v6-form-group label=${_("Confirm password")}>
                    <pf-v6-text-input type="password" .value=${this.#confirmPassword}
                        @input=${(e: InputEvent) => { this.#confirmPassword = (e.target as HTMLInputElement).value }}>
                    </pf-v6-text-input>
                </pf-v6-form-group>
                <pf-v6-button variant="primary" @click=${() => this.#changePassword(key.name!)}>
                    ${_("Change password")}
                </pf-v6-button>
            </pf-v6-form>`;
    }

    override render() {
        if (!this.#keys) return nothing;

        const items = Object.keys(this.#keys.items);

        return html`
            ${this.#unlockKeyName ? html`
                <pf-v6-modal open position="top" variant="small"
                             @close=${() => { this.#unlockKeyName = '' }}>
                    <span slot="header">${cockpit.format(_("Unlock key $0"), this.#unlockKeyName)}</span>
                    <pf-v6-form @submit=${(e: Event) => { e.preventDefault(); this.#unlockKey() }}>
                        ${this.#dialogError ? html`<pf-v6-alert variant="danger">${this.#dialogError}</pf-v6-alert>` : nothing}
                        <pf-v6-form-group label=${_("Password")}>
                            <pf-v6-text-input type="password" id="${this.#unlockKeyName}-password"
                                .value=${this.#unlockPassword}
                                @input=${(e: InputEvent) => { this.#unlockPassword = (e.target as HTMLInputElement).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>
                    </pf-v6-form>
                    <pf-v6-button slot="footer" variant="primary" @click=${() => this.#unlockKey()}>${_("Unlock")}</pf-v6-button>
                    <pf-v6-button slot="footer" variant="link" @click=${() => { this.#unlockKeyName = '' }}>${_("Cancel")}</pf-v6-button>
                </pf-v6-modal>
            ` : nothing}
            <pf-v6-modal open position="top" variant="medium" id="credentials-modal"
                         @close=${() => this.dialogResult.resolve()}>
                <span slot="header">${_("SSH keys")}</span>
                <div class="pf-v6-l-stack pf-m-gutter">
                    ${this.#dialogError && !this.#unlockKeyName
                        ? html`<pf-v6-alert variant="danger">${this.#dialogError}</pf-v6-alert>`
                        : nothing}
                    <div class="pf-v6-l-flex pf-m-justify-content-space-between">
                        <span>${_("Use the following keys to authenticate against other systems")}</span>
                        <pf-v6-button variant="secondary" id="ssh-file-add-custom"
                            @click=${() => { this.#addNewKey = true }}>
                            ${_("Add key")}
                        </pf-v6-button>
                    </div>
                    ${this.#addNewKey ? html`
                        <div class="pf-v6-l-grid pf-m-gutter">
                            <div class="pf-v6-l-grid__item pf-m-9-col" id="ssh-file-add-key">
                                <pf-v6-text-input placeholder=${_("Path to file")}
                                    .value=${this.#newKeyPath}
                                    @input=${(e: InputEvent) => { this.#newKeyPath = (e.target as HTMLInputElement).value }}>
                                </pf-v6-text-input>
                                ${this.#newKeyPathError ? html`
                                    <small class="pf-v6-c-helper-text__item pf-m-error">${this.#newKeyPathError}</small>
                                ` : nothing}
                            </div>
                            <div class="pf-v6-l-grid__item pf-m-3-col">
                                <pf-v6-button id="ssh-file-add" variant="secondary"
                                    ?disabled=${this.#addNewKeyLoading || !this.#newKeyPath}
                                    ?loading=${this.#addNewKeyLoading}
                                    @click=${() => this.#addCustomKey()}>
                                    ${_("Add")}
                                </pf-v6-button>
                            </div>
                        </div>
                    ` : nothing}
                    <pf-v6-table compact id="credential-keys" aria-label=${_("SSH keys")}>
                        <pf-v6-tbody>
                            ${items.map(id => {
                                const key = this.#keys!.items[id];
                                const isExpanded = this.#expandedKey === id;
                                return html`
                                    <pf-v6-tr data-name=${key.name || key.comment}
                                        data-loaded=${!!key.loaded}
                                        @click=${() => { this.#expandedKey = isExpanded ? null : id; this.#expandedTab = 0; this.#changePasswordStatus = 'idle' }}>
                                        <pf-v6-td>${key.name || key.comment}</pf-v6-td>
                                        <pf-v6-td>
                                            <pf-v6-switch aria-label=${_("Use key")}
                                                ?checked=${!!key.loaded}
                                                @change=${(e: Event) => {
                                                    e.stopPropagation();
                                                    this.#onToggleKey(id, !(key.loaded));
                                                }}>
                                            </pf-v6-switch>
                                        </pf-v6-td>
                                    </pf-v6-tr>
                                    ${isExpanded ? html`
                                        <pf-v6-tr class="pf-v6-c-table__expandable-row pf-m-expanded">
                                            <pf-v6-td colspan="2">
                                                <pf-v6-tabs>
                                                    <pf-v6-tab slot="tab" ?active=${this.#expandedTab === 0}
                                                        @click=${() => { this.#expandedTab = 0 }}>${_("Details")}</pf-v6-tab>
                                                    <pf-v6-tab slot="tab" ?active=${this.#expandedTab === 1}
                                                        @click=${() => { this.#expandedTab = 1 }}>${_("Public key")}</pf-v6-tab>
                                                    <pf-v6-tab slot="tab" ?active=${this.#expandedTab === 2}
                                                        @click=${() => { this.#expandedTab = 2; this.#changePasswordStatus = 'idle' }}>${_("Password")}</pf-v6-tab>
                                                </pf-v6-tabs>
                                                <div style="padding: var(--pf-v6-global--spacer--md)">
                                                    ${this.#expandedTab === 0 ? this.#renderKeyDetails(key) : nothing}
                                                    ${this.#expandedTab === 1 ? this.#renderKeyPublic(key) : nothing}
                                                    ${this.#expandedTab === 2 ? this.#renderKeyPassword(key) : nothing}
                                                </div>
                                            </pf-v6-td>
                                        </pf-v6-tr>
                                    ` : nothing}
                                `;
                            })}
                        </pf-v6-tbody>
                    </pf-v6-table>
                </div>
                <pf-v6-button slot="footer" variant="secondary" @click=${() => this.dialogResult.resolve()}>
                    ${_("Close")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-credentials-modal': CredentialsModal;
    }
}
