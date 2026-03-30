/*
 * Copyright (C) 2016 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import "menu-select-widget.scss";

const _ = cockpit.gettext;

export interface ProfileEntry {
    name: string;
    title: string;
    description: string;
    active: boolean;
    recommended?: boolean;
    inconsistent?: boolean;
}

@customElement('profiles-menu-dialog-body')
export class ProfilesMenuDialogBody extends LitElement {
    @property() accessor active_profile = '';
    @property({ attribute: false }) accessor profiles: ProfileEntry[] = [];
    @property({ type: Boolean }) accessor isDisabled = false;

    @state() accessor #selected = '';

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#selected = this.active_profile;
    }

    override render() {
        return html`
            <div class="pf-v6-c-menu ct-menu-select-widget pf-m-plain pf-m-scrollable">
                <div class="pf-v6-c-menu__content">
                    <ul class="pf-v6-c-menu__list">
                        ${this.profiles.map(itm => html`
                            <li class="pf-v6-c-menu__list-item ${this.#selected === itm.name ? 'pf-m-selected' : ''}"
                                data-value=${itm.name}
                                @click=${() => {
                                    if (!this.isDisabled) {
                                        this.#selected = itm.name;
                                        this.dispatchEvent(new CustomEvent('profile-select', {
                                            detail: { name: itm.name }, bubbles: true, composed: true
                                        }));
                                    }
                                }}>
                                <button class="pf-v6-c-menu__item" type="button" ?disabled=${this.isDisabled}>
                                    <span class="pf-v6-c-menu__item-main">
                                        <span class="pf-v6-c-menu__item-text">
                                            <div class="pf-v6-l-flex pf-m-align-items-center">
                                                <p>${itm.title}</p>
                                                <div>
                                                    ${itm.recommended ? html`<pf-v6-label color="green">${_("recommended")}</pf-v6-label>` : ''}
                                                    ${itm.active ? html`<pf-v6-label color="blue">${_("active")}</pf-v6-label>` : ''}
                                                    ${itm.inconsistent ? html`<pf-v6-label color="orange">${_("inconsistent")}</pf-v6-label>` : ''}
                                                </div>
                                            </div>
                                        </span>
                                    </span>
                                    <span class="pf-v6-c-menu__item-description">${itm.description}</span>
                                </button>
                            </li>`)}
                    </ul>
                </div>
            </div>`;
    }
}

declare global { interface HTMLElementTagNameMap { 'profiles-menu-dialog-body': ProfilesMenuDialogBody; } }
