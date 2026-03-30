/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import { ServerTime } from 'serverTime.js';
import * as timeformat from "timeformat";
import { dialogsContext, type Dialogs } from "dialogs.ts";
import { consume } from '@lit/context';

import "cockpit-components-shutdown.scss";

const _ = cockpit.gettext;

interface DelayOption {
    value?: string;
    content?: string;
    decorator?: string;
    key?: string;
}

@customElement('cockpit-shutdown-modal')
export class ShutdownModal extends LitElement {
    @property({ type: Boolean }) accessor shutdown = false;
    @property({ attribute: false }) accessor onClose: (() => void) | undefined;

    @consume({ context: dialogsContext, subscribe: true })
    accessor #dialogs!: Dialogs;

    @state() accessor #error = '';
    @state() accessor #dateError = '';
    @state() accessor #message = '';
    @state() accessor #selected = '1';
    @state() accessor #dateObject: Date | undefined;
    @state() accessor #startDate: Date | undefined;
    @state() accessor #date = '';
    @state() accessor #time = '';
    @state() accessor #when = '+1';
    @state() accessor #formFilled = false;

    #dateSpawn: any = null;
    #serverTime = new ServerTime();

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#serverTime.wait()
            .then(() => {
                const dateObject = this.#serverTime.utc_fake_now;
                const date = dateObject.toISOString().split("T")[0];
                const hour = dateObject.getUTCHours();
                const minute = dateObject.getUTCMinutes();
                this.#dateObject = dateObject;
                this.#date = date;
                this.#startDate = new Date(dateObject.toDateString());
                this.#time = hour.toString().padStart(2, "0") + ":" + minute.toString().padStart(2, "0");
            })
            .always(() => { this.#formFilled = true; });
    }

    #close() {
        if (this.onClose)
            this.onClose();
        else
            this.#dialogs.close();
    }

    #calculate() {
        if (this.#dateSpawn)
            this.#dateSpawn.close("cancelled");

        if (this.#selected !== "x") {
            this.#when = "+" + this.#selected;
            this.#error = '';
            this.#dateError = '';
            return;
        }

        // Parse time from the input
        const timeParts = this.#time.split(":");
        const hour = timeParts.length >= 2 ? parseInt(timeParts[0], 10) : null;
        const minute = timeParts.length >= 2 ? parseInt(timeParts[1], 10) : null;

        const time_error = hour === null || isNaN(hour) || minute === null || isNaN(minute);
        const date_error = !this.#dateObject;

        if (time_error && date_error) {
            this.#dateError = _("Invalid date format and invalid time format");
            return;
        } else if (time_error) {
            this.#dateError = _("Invalid time format");
            return;
        } else if (date_error) {
            this.#dateError = _("Invalid date format");
            return;
        }

        const cmd = ["date", "--date=" + (new Intl.DateTimeFormat('en-us').format(this.#dateObject)) + " " + this.#time, "+%s"];
        this.#dateSpawn = cockpit.spawn(cmd, { err: "message" });
        this.#dateSpawn.then((data: string) => {
            const input_timestamp = parseInt(data, 10);
            const server_timestamp = parseInt(String(this.#serverTime.now.getTime() / 1000), 10);
            let offset = Math.ceil((input_timestamp - server_timestamp) / 60);

            /* If the time in minutes just changed, make it happen now */
            if (offset === -1) {
                offset = 0;
            } else if (offset < 0) {
                this.#dateError = _("Cannot schedule event in the past");
                return;
            }

            this.#when = "+" + offset;
            this.#error = '';
            this.#dateError = '';
        });
        this.#dateSpawn.catch((e: any) => {
            if (e.problem === "cancelled")
                return;
            this.#error = e.toString();
        });
        this.#dateSpawn.finally(() => { this.#dateSpawn = null; });
    }

    #onSubmit(event: Event) {
        const arg = this.shutdown ? "--poweroff" : "--reboot";
        if (!this.shutdown)
            cockpit.hint("restart");

        cockpit.spawn(["shutdown", arg, this.#when, this.#message], { superuser: "require", err: "message" })
            .then(() => this.#close())
            .catch((e: any) => { this.#error = e.toString(); });

        event.preventDefault();
    }

    #dateRangeValidator(date: Date): string {
        if (this.#startDate && date < this.#startDate) {
            return _("Cannot schedule event in the past");
        }
        return '';
    }

    override render() {
        const options: DelayOption[] = [
            { value: "0", content: _("No delay") },
            { decorator: "divider", key: "divider" },
            { value: "1", content: _("1 minute") },
            { value: "5", content: _("5 minutes") },
            { value: "20", content: _("20 minutes") },
            { value: "40", content: _("40 minutes") },
            { value: "60", content: _("60 minutes") },
            { decorator: "divider", key: "divider-2" },
            { value: "x", content: _("Specific time") },
        ];

        return html`
            <pf-v6-modal open position="top" variant="medium"
                id="shutdown-dialog"
                @cancel=${(e: Event) => { e.preventDefault(); this.#close(); }}>
                <span slot="header">${this.shutdown ? _("Shut down") : _("Reboot")}</span>

                <form class="pf-v6-c-form pf-m-horizontal"
                    @submit=${(e: Event) => this.#onSubmit(e)}>
                    <div class="pf-v6-c-form__group">
                        <div class="pf-v6-c-form__group-label">
                            <label class="pf-v6-c-form__label" for="message">
                                <span class="pf-v6-c-form__label-text">${_("Message to logged in users")}</span>
                            </label>
                        </div>
                        <div class="pf-v6-c-form__group-control">
                            <textarea class="pf-v6-c-form-control" id="message"
                                style="resize: vertical"
                                .value=${this.#message}
                                @input=${(e: Event) => { this.#message = (e.target as HTMLTextAreaElement).value; }}></textarea>
                        </div>
                    </div>
                    <div class="pf-v6-c-form__group">
                        <div class="pf-v6-c-form__group-label">
                            <label class="pf-v6-c-form__label" for="delay">
                                <span class="pf-v6-c-form__label-text">${_("Delay")}</span>
                            </label>
                        </div>
                        <div class="pf-v6-c-form__group-control">
                            <div class="pf-v6-l-flex shutdown-delay-group pf-m-align-items-center">
                                <cockpit-simple-select
                                    .toggleProps=${{ id: "delay", className: 'shutdown-select-delay' }}
                                    .options=${options}
                                    .selected=${this.#selected}
                                    ?disabled=${!this.#formFilled}
                                    @select=${(e: CustomEvent) => {
                                        this.#selected = e.detail.value;
                                        this.#calculate();
                                    }}>
                                </cockpit-simple-select>
                                ${this.#selected === "x"
                                    ? html`
                                        <input type="date" class="pf-v6-c-form-control shutdown-date-picker"
                                            aria-label="${_("Pick date")}"
                                            ?disabled=${!this.#formFilled}
                                            .value=${this.#date}
                                            min=${this.#startDate ? this.#startDate.toISOString().split("T")[0] : ''}
                                            @change=${(e: Event) => {
                                                const val = (e.target as HTMLInputElement).value;
                                                this.#date = val;
                                                this.#dateObject = val ? new Date(val) : undefined;
                                                this.#calculate();
                                            }}
                                            @blur=${() => this.#calculate()} />
                                        <input type="time" class="pf-v6-c-form-control shutdown-time-picker"
                                            id="shutdown-time"
                                            ?disabled=${!this.#formFilled}
                                            .value=${this.#time}
                                            @change=${(e: Event) => {
                                                this.#time = (e.target as HTMLInputElement).value;
                                                this.#calculate();
                                            }}
                                            @blur=${() => this.#calculate()} />`
                                    : nothing}
                            </div>
                            ${this.#dateError
                                ? html`<cockpit-form-helper
                                    fieldId="delay"
                                    .helperTextInvalid=${this.#dateError}
                                ></cockpit-form-helper>`
                                : nothing}
                        </div>
                    </div>
                </form>
                ${this.#error
                    ? html`<pf-v6-alert variant="danger" inline>
                        <span slot="header">${this.#error}</span>
                    </pf-v6-alert>`
                    : nothing}

                <pf-v6-button slot="footer" variant="danger"
                    ?disabled=${!!(this.#error || this.#dateError)}
                    @click=${(e: Event) => this.#onSubmit(e)}>
                    ${this.shutdown ? _("Shut down") : _("Reboot")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link"
                    @click=${() => this.#close()}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-shutdown-modal': ShutdownModal;
    }
}
