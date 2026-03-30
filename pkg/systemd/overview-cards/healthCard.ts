/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html } from 'lit';
import { customElement } from 'lit/decorators.js';

import '../page-status.js';
import './insights.js';
import './cryptoPolicies.js';
import './shutdownStatus.js';
import './uncleanShutdownStatus.js';
import './lastLogin.js';
import './smart-status.js';

import "./healthCard.scss";

const _ = cockpit.gettext;

@customElement('health-card')
export class HealthCard extends LitElement {
    override createRenderRoot() { return this; }

    override render() {
        return html`
            <div class="pf-v6-c-card system-health">
                <div class="pf-v6-c-card__title">${_("Health")}</div>
                <div class="pf-v6-c-card__body">
                    <ul class="system-health-events">
                        <page-status-notifications></page-status-notifications>
                        <insights-status></insights-status>
                        <crypto-policy-status></crypto-policy-status>
                        <shutdown-status></shutdown-status>
                        <unclean-shutdown-status></unclean-shutdown-status>
                        <smart-overview-status></smart-overview-status>
                        <last-login-status></last-login-status>
                    </ul>
                </div>
                <div class="pf-v6-c-card__footer"></div>
            </div>`;
    }
}

declare global { interface HTMLElementTagNameMap { 'health-card': HealthCard; } }
