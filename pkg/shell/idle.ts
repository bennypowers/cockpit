/*
 * Copyright (C) 2024 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

/* Session timing out after inactivity */

import cockpit from "cockpit";

import { LitElement, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import { EventEmitter } from "cockpit/event";

const _ = cockpit.gettext;

interface IdleTimeoutStateEvents {
    update: () => void;
}

export class IdleTimeoutState extends EventEmitter<IdleTimeoutStateEvents> {
    #final_countdown_secs = 30;
    #standard_login = window.localStorage['standard-login'];

    #final_countdown_timer: number = -1;
    #session_timeout: number = 0;
    #current_idle_time: number = 0;

    final_countdown: null | number = null;

    constructor() {
        super();

        cockpit.dbus(null, { bus: "internal" }).call("/config", "cockpit.Config", "GetUInt",
                                                     ["Session", "IdleTimeout", 0, 240, 0], {})
                .then(result => {
                    this.#session_timeout = (result[0] as number) * 60000;
                    if (this.#session_timeout > 0 && this.#standard_login) {
                        this.setupIdleResetEventListeners(window);
                        window.setInterval(this.#idleTick, 5000);
                    }
                })
                .catch(e => {
                    if (e.message.indexOf("GetUInt not available") === -1)
                        console.warn(e.message);
                });
    }

    #update() {
        this.emit("update");
    }

    #idleTick = () => {
        this.#current_idle_time += 5000;
        if (this.final_countdown === null &&
            this.#current_idle_time >= this.#session_timeout - this.#final_countdown_secs * 1000) {
            this.final_countdown = this.#final_countdown_secs;
            this.#final_countdown_timer = window.setInterval(this.#finalCountdownTick, 1000);
            this.#update();
        }
    };

    #finalCountdownTick = () => {
        cockpit.assert(this.final_countdown !== null);
        this.final_countdown -= 1;
        if (this.final_countdown <= 0)
            cockpit.logout(true, _("You have been logged out due to inactivity."));
        this.#update();
    };

    #resetTimer = () => {
        if (this.final_countdown === null)
            this.#current_idle_time = 0;
    };

    setupIdleResetEventListeners(win: Window) {
        if (this.#session_timeout > 0 && this.#standard_login) {
            win.addEventListener("mousemove", this.#resetTimer, false);
            win.addEventListener("mousedown", this.#resetTimer, false);
            win.addEventListener("keypress", this.#resetTimer, false);
            win.addEventListener("touchmove", this.#resetTimer, false);
            win.addEventListener("scroll", this.#resetTimer, false);
        }
    }

    cancel_final_countdown() {
        this.#current_idle_time = 0;
        this.final_countdown = null;
        window.clearInterval(this.#final_countdown_timer);
        this.#update();
    }
}

@customElement('cockpit-final-countdown-modal')
export class FinalCountdownModal extends LitElement {
    @property({ attribute: false }) accessor state!: IdleTimeoutState;

    override createRenderRoot() {
        return this;
    }

    override render() {
        if (this.state?.final_countdown === null)
            return nothing;

        return html`
            <pf-v6-modal open position="top" variant="medium" id="session-timeout-modal">
                <span slot="header">${_("Session is about to expire")}</span>
                <p>${cockpit.format(_("You will be logged out in $0 seconds."), this.state.final_countdown)}</p>
                <pf-v6-button slot="footer" variant="primary"
                    @click=${() => this.state.cancel_final_countdown()}>
                    ${_("Continue session")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-final-countdown-modal': FinalCountdownModal;
    }
}
