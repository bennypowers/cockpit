/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement } from 'lit/decorators.js';

import { superuser } from "superuser";

const _ = cockpit.gettext;

@customElement('superuser-alert')
export class SuperuserAlert extends LitElement {
    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        superuser.addEventListener("changed", () => this.requestUpdate());
    }

    override render() {
        if (superuser.allowed || !superuser.configured)
            return nothing;

        return html`
            <section class="pf-v6-c-page__main-section">
                <pf-v6-alert variant="warning" inline>
                    <span slot="header">${_("Web console is running in limited access mode.")}</span>
                    <span slot="action">
                        <cockpit-superuser-button></cockpit-superuser-button>
                    </span>
                </pf-v6-alert>
            </section>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'superuser-alert': SuperuserAlert;
    }
}
