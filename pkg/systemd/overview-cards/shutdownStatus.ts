/*
 * Copyright (C) 2022 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import * as timeformat from "timeformat";

import "./shutdownStatus.scss";

const _ = cockpit.gettext;

@customElement('shutdown-status')
export class ShutDownStatus extends LitElement {
    @state() accessor #shutdownType: string | null = null;
    @state() accessor #shutdownTime: number | null = 0;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#getScheduledShutdown();
        cockpit.file("/run/systemd/shutdown/scheduled").watch(() => this.#getScheduledShutdown());
    }

    #getScheduledShutdown() {
        const client = cockpit.dbus("org.freedesktop.login1");
        client.call("/org/freedesktop/login1", "org.freedesktop.DBus.Properties", "Get",
            ["org.freedesktop.login1.Manager", "ScheduledShutdown"], { type: "ss" })
            .then(([result]: any) => {
                const [type, time] = result.v;
                this.#shutdownType = type;
                this.#shutdownTime = time;
            })
            .catch((err: any) => console.warn("Failed to get ScheduledShutdown property", err.toString()));
    }

    #cancelShutdown() {
        const client = cockpit.dbus("org.freedesktop.login1", { superuser: "try" });
        client.call("/org/freedesktop/login1", "org.freedesktop.login1.Manager", "CancelScheduledShutdown")
            .then(([cancelled]: any) => { if (!cancelled) console.warn("Unable to cancel shutdown") })
            .catch((err: any) => console.warn("Failed to cancel shutdown", err.toString()));
    }

    override render() {
        if (this.#shutdownType !== "poweroff" && this.#shutdownType !== "reboot") {
            if (this.#shutdownType !== null && this.#shutdownType !== "")
                console.log(`unsupported shutdown type ${this.#shutdownType}`);
            return nothing;
        }

        let displayDate = null;
        if (this.#shutdownTime) {
            const date = new Date(this.#shutdownTime / 1000);
            const now = new Date();
            displayDate = date.getFullYear() == now.getFullYear()
                ? timeformat.dateTimeNoYear(date)
                : timeformat.dateTime(date);
        }

        const isPoweroff = this.#shutdownType === "poweroff";
        const text = isPoweroff ? _("Scheduled poweroff at $0") : _("Scheduled reboot at $0");
        const cancelText = isPoweroff ? _("Cancel poweroff") : _("Cancel reboot");
        const iconClass = isPoweroff ? "shutdown-status-poweroff-icon" : "reboot-status-poweroff-icon";

        return html`
            <li id="system-health-shutdown-status">
                <div class="pf-v6-l-flex pf-m-nowrap">
                    <div><pf-v6-icon icon=${isPoweroff ? "power-off" : "redo"} set="fas" class=${iconClass}></pf-v6-icon></div>
                    <div class="pf-v6-l-flex pf-m-space-items-none pf-m-column" id="system-health-shutdown-status-text">
                        ${cockpit.format(text, displayDate)}
                        <div>
                            <a href="#" class="pf-v6-c-button pf-m-link pf-m-inline pf-v6-u-font-size-sm"
                               id="system-health-shutdown-status-cancel-btn"
                               @click=${(ev: Event) => { ev.preventDefault(); this.#cancelShutdown() }}>
                                ${cancelText}
                            </a>
                        </div>
                    </div>
                </div>
            </li>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'shutdown-status': ShutDownStatus;
    }
}
