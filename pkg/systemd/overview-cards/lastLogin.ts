/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import * as timeformat from "timeformat";
import { getLastlog2 } from "logins";

import './lastLogin.scss';

const _ = cockpit.gettext;

const generate_line = (host?: string, line?: string): string => {
    if (host && line) return cockpit.format(_("from <host> on <terminal>", "from $0 on $1"), host, line);
    else if (host) return cockpit.format(_("from <host>", "from $0"), host);
    else if (line) return cockpit.format(_("on <terminal>", "on $0"), line);
    return "";
};

const getFormattedDateTime = (time: number): string => {
    const now = new Date();
    const date = new Date(time);
    return date.getFullYear() == now.getFullYear() ? timeformat.dateTimeNoYear(date) : timeformat.dateTime(date);
};

@customElement('last-login-status')
export class LastLogin extends LitElement {
    @state() accessor #messages: any = null;
    @state() accessor #lastlog: any = null;
    @state() accessor #name: string | null = null;

    override createRenderRoot() { return this; }

    override async connectedCallback() {
        super.connectedCallback();
        const user = await cockpit.user();
        this.#name = user.name;

        const bridge = cockpit.dbus(null, { bus: "internal" });
        try {
            const [reply] = await bridge.call("/LoginMessages", "cockpit.LoginMessages", "Get", []);
            const obj = JSON.parse(reply as string);
            if (obj.version == 1) this.#messages = obj;
            else if (obj.version !== undefined) console.error("unknown login-messages:", reply);
        } catch (error) { console.error("failed to fetch login messages:", error); }

        try { this.#lastlog = (await getLastlog2(user.name))[user.name]; }
        catch (error) { console.log("failed to fetch lastlog2:", error); }
    }

    override render() {
        const lastLoginTime: number | undefined = this.#messages?.['last-login-time'] ?? this.#lastlog?.time;
        if (!lastLoginTime) return nothing;

        const lastLoginFrom = this.#messages?.['last-login-host'] || this.#lastlog?.host;
        const lastLoginPort = this.#messages?.['last-login-line'] || this.#lastlog?.tty;
        const failedLogins = this.#messages?.['fail-count'];
        const lastLoginText = _("Last successful login:") + " " + getFormattedDateTime(lastLoginTime * 1000);

        let icon, headerText, underlineText;
        let headerClass = "pf-v6-u-text-break-word";
        let underlineClass = "pf-v6-u-text-break-word";

        if (failedLogins) {
            const iconClass = failedLogins > 5 ? "system-information-failed-login-danger-icon" : "system-information-failed-login-warning-icon";
            headerClass += failedLogins > 5 ? " system-information-failed-login-danger" : " system-information-failed-login-warning";
            icon = html`<pf-v6-icon icon="exclamation-triangle" set="fas" class=${iconClass}></pf-v6-icon>`;
            headerText = cockpit.format(cockpit.ngettext("$0 failed login attempt", "$0 failed login attempts", failedLogins), failedLogins);
            underlineText = getFormattedDateTime(lastLoginTime * 1000) + " " + generate_line(lastLoginFrom, lastLoginPort);
        } else {
            icon = html`<pf-v6-icon icon="user" set="fas" class="system-information-last-login-icon"></pf-v6-icon>`;
            headerText = lastLoginText;
            underlineClass += " ct-grey-text pf-v6-u-font-size-sm";
            underlineText = generate_line(lastLoginFrom, lastLoginPort);
        }

        return html`
            <li class="last-login" id="page_status_last_login">
                <div class="pf-v6-l-flex pf-m-nowrap">
                    <div>${icon}</div>
                    <div>
                        <div id="system_last_login" class=${headerClass}>${headerText}</div>
                        <div id="system_last_login_from" class=${underlineClass}>${underlineText}</div>
                        ${failedLogins ? html`<div id="system_last_login_success" class="pf-v6-u-text-break-word">${lastLoginText}</div>` : nothing}
                        ${this.#name
                            ? html`<a href="#" class="pf-v6-c-button pf-m-link pf-m-inline pf-v6-u-font-size-sm"
                                @click=${(ev: Event) => { ev.preventDefault(); cockpit.jump("/users#/" + this.#name) }}>${_("View login history")}</a>`
                            : nothing}
                    </div>
                </div>
            </li>`;
    }
}

declare global { interface HTMLElementTagNameMap { 'last-login-status': LastLogin; } }
