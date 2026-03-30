/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import { dialogsContext, type Dialogs } from "dialogs.js";
import { updateTime } from './services.js';
import { create_timer } from './timer-dialog-helpers.js';
import * as timeformat from "timeformat";

import "./timers.scss";

const _ = cockpit.gettext;

@customElement('create-timer-dialog-button')
export class CreateTimerDialogButton extends LitElement {
    @property() accessor owner = 'system';
    @property({ type: Boolean }) accessor isLoading = false;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <pf-v6-button variant="secondary" id="create-timer"
                ?disabled=${this.isLoading}
                @click=${() => {
                    updateTime();
                    this.dialogs.show(html`<timer-dialog-element .owner=${this.owner}></timer-dialog-element>`);
                }}>
                ${_("Create timer")}
            </pf-v6-button>`;
    }
}

interface RepeatPattern {
    key: number;
    time?: string;
    isOpen?: boolean;
    second?: string;
    minute?: string;
    day?: string | number;
    date?: string;
}

@customElement('timer-dialog-element')
export class TimerDialogElement extends LitElement {
    @property() accessor owner = 'system';
    @property({ attribute: false }) accessor timer: any = null;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #command = '';
    @state() accessor #delay = 'specific-time';
    @state() accessor #delayNumber = '0';
    @state() accessor #delayUnit = 'sec';
    @state() accessor #description = '';
    @state() accessor #dialogError: string | undefined = undefined;
    @state() accessor #inProgress = false;
    @state() accessor #name = '';
    @state() accessor #repeat = 'no';
    @state() accessor #repeatPatterns: RepeatPattern[] = [];
    @state() accessor #specificTime = "00:00";
    @state() accessor #submitted = false;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        if (this.timer) {
            this.#command = this.timer.command || '';
            this.#delay = this.timer.delay || 'specific-time';
            this.#delayNumber = String(this.timer.delayNumber || 0);
            this.#delayUnit = this.timer.delayUnit || 'sec';
            this.#description = this.timer.description || '';
            this.#name = this.timer.name || '';
            this.#repeat = this.timer.repeat || 'no';
            this.#repeatPatterns = this.timer.repeatPatterns || [];
            this.#specificTime = this.timer.specificTime || "00:00";
        }
    }

    #getValidationFailed() {
        const v: Record<string, boolean> = {};
        if (!this.#name.trim().length || !/^[a-zA-Z0-9:_.@-]+$/.test(this.#name))
            v.name = true;
        if (!this.#description.trim().length)
            v.description = true;
        if (!this.#command.trim().length)
            v.command = true;
        if (!/^[0-9]+$/.test(this.#delayNumber))
            v.delayNumber = true;
        return v;
    }

    #onSubmit(event?: Event) {
        this.#submitted = true;

        if (event)
            event.preventDefault();

        const validationFailed = this.#getValidationFailed();
        if (Object.keys(validationFailed).length)
            return false;

        create_timer({
            name: this.#name,
            description: this.#description,
            command: this.#command,
            delay: this.#delay,
            delayUnit: this.#delayUnit,
            delayNumber: this.#delayNumber,
            repeat: this.#repeat,
            specificTime: this.#specificTime,
            repeatPatterns: this.#repeatPatterns,
            owner: this.owner
        })
            .then(() => this.dialogs.close())
            .catch((exc: Error) => {
                this.#dialogError = exc.message;
                this.#inProgress = false;
            });

        return false;
    }

    override render() {
        const validationFailed = this.#getValidationFailed();

        return html`
            <pf-v6-modal id="timer-dialog" variant="medium" position="top"
                ?open=${true} @close=${() => this.dialogs.close()}>
                <span slot="header">${!this.timer ? _("Create timer") : _("Edit timer")}</span>

                ${this.#dialogError
                    ? html`<cockpit-modal-error .dialogError=${_("Timer creation failed")} .dialogErrorDetail=${this.#dialogError}></cockpit-modal-error>`
                    : nothing}

                <form class="pf-v6-c-form pf-m-horizontal" @submit=${(e: Event) => this.#onSubmit(e)}>
                    ${this.timer && !this.timer.delay
                        ? html`<div class="pf-v6-c-form__alert">
                            <pf-v6-alert variant="danger" inline>
                                <span slot="header">${_("Failed to get the starting conditions for the timer")}</span>
                            </pf-v6-alert>
                        </div>`
                        : nothing}
                    ${this.timer && !this.timer.command
                        ? html`<div class="pf-v6-c-form__alert">
                            <pf-v6-alert variant="danger" inline>
                                <span slot="header">${_("Failed to get the timer command")}</span>
                            </pf-v6-alert>
                        </div>`
                        : nothing}

                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="servicename">${_("Name")}</label>
                        <div class="pf-v6-c-form__group-control">
                            <input class="pf-v6-c-form-control" type="text" id="servicename"
                                .value=${this.#name}
                                ?readonly=${!!this.timer}
                                @input=${(e: Event) => this.#name = (e.target as HTMLInputElement).value} />
                            ${this.#submitted && validationFailed.name
                                ? html`<div class="pf-v6-c-form__helper-text">
                                    <div class="pf-v6-c-helper-text__item pf-m-error">
                                        ${!this.#name.trim().length ? _("This field cannot be empty") : _("Only alphabets, numbers, : , _ , . , @ , - are allowed")}
                                    </div>
                                </div>`
                                : nothing}
                        </div>
                    </div>

                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="description">${_("Description")}</label>
                        <div class="pf-v6-c-form__group-control">
                            <input class="pf-v6-c-form-control" type="text" id="description"
                                .value=${this.#description}
                                @input=${(e: Event) => this.#description = (e.target as HTMLInputElement).value} />
                            ${this.#submitted && validationFailed.description
                                ? html`<div class="pf-v6-c-form__helper-text">
                                    <div class="pf-v6-c-helper-text__item pf-m-error">${_("This field cannot be empty")}</div>
                                </div>`
                                : nothing}
                        </div>
                    </div>

                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="command">${_("Shell command")}</label>
                        <div class="pf-v6-c-form__group-control">
                            <input class="pf-v6-c-form-control" type="text" id="command"
                                .value=${this.#command}
                                @input=${(e: Event) => this.#command = (e.target as HTMLInputElement).value} />
                            <div class="pf-v6-c-form__helper-text">
                                ${this.#submitted && validationFailed.command
                                    ? html`<div class="pf-v6-c-helper-text__item pf-m-error">${_("This field cannot be empty")}</div>`
                                    : html`<div class="pf-v6-c-helper-text__item">${_("This command will be executed by /bin/sh.")}</div>`}
                            </div>
                        </div>
                    </div>

                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label">${_("Trigger")}</label>
                        <div class="pf-v6-c-form__group-control">
                            <div class="pf-v6-l-flex">
                                <label>
                                    <input type="radio" name="boot-or-specific-time" id="specific-time"
                                        ?checked=${this.#delay == "specific-time"}
                                        @change=${() => { this.#delay = "specific-time" }} />
                                    ${_("At specific time")}
                                </label>
                                <label>
                                    <input type="radio" name="boot-or-specific-time" id="system-boot"
                                        ?checked=${this.#delay == "system-boot"}
                                        @change=${() => { this.#delay = "system-boot" }} />
                                    ${_("After system boot")}
                                </label>
                            </div>

                            ${this.#delay == "system-boot"
                                ? html`
                                    <div class="pf-v6-c-form__group delay-group">
                                        <label class="pf-v6-c-form__label">${_("Delay")}</label>
                                        <div class="pf-v6-l-flex">
                                            <input class="pf-v6-c-form-control delay-number" type="text"
                                                .value=${this.#delayNumber}
                                                @input=${(e: Event) => this.#delayNumber = (e.target as HTMLInputElement).value} />
                                            <select class="pf-v6-c-form-control delay-unit"
                                                .value=${this.#delayUnit}
                                                @change=${(e: Event) => this.#delayUnit = (e.target as HTMLSelectElement).value}>
                                                <option value="sec">${_("Seconds")}</option>
                                                <option value="min">${_("Minutes")}</option>
                                                <option value="hr">${_("Hours")}</option>
                                                <option value="weeks">${_("Weeks")}</option>
                                            </select>
                                        </div>
                                        ${this.#submitted && validationFailed.delayNumber
                                            ? html`<div class="pf-v6-c-helper-text__item pf-m-error">${_("Delay must be a number")}</div>`
                                            : nothing}
                                    </div>`
                                : nothing}

                            ${this.#delay == "specific-time"
                                ? html`
                                    <div class="pf-v6-c-form__group">
                                        <label class="pf-v6-c-form__label">${_("Repeat")}</label>
                                        <select class="pf-v6-c-form-control" id="drop-repeat"
                                            .value=${this.#repeat}
                                            @change=${(e: Event) => this.#onRepeatChange((e.target as HTMLSelectElement).value)}>
                                            <option value="no">${_("Don't repeat")}</option>
                                            <option value="minutely">${_("Minutely")}</option>
                                            <option value="hourly">${_("Hourly")}</option>
                                            <option value="daily">${_("Daily")}</option>
                                            <option value="weekly">${_("Weekly")}</option>
                                            <option value="monthly">${_("Monthly")}</option>
                                            <option value="yearly">${_("Yearly")}</option>
                                        </select>
                                    </div>

                                    ${this.#repeat == "no"
                                        ? html`
                                            <div class="pf-v6-c-form__group">
                                                <label class="pf-v6-c-form__label">${_("Run at")}</label>
                                                <input class="pf-v6-c-form-control create-timer-time-picker specific-no-repeat" type="time"
                                                    .value=${this.#specificTime}
                                                    @change=${(e: Event) => this.#specificTime = (e.target as HTMLInputElement).value} />
                                            </div>`
                                        : nothing}

                                    ${this.#repeatPatterns.map((item, idx) => this.#renderRepeatPattern(item, idx))}
                                `
                                : nothing}
                        </div>
                    </div>
                </form>

                <pf-v6-button slot="footer" variant="primary" id="timer-save-button"
                    ?loading=${this.#inProgress} ?disabled=${this.#inProgress}
                    @click=${() => this.#onSubmit()}>
                    ${_("Save")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link" id="timer-dialog-close-button"
                    @click=${() => this.dialogs.close()}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }

    #onRepeatChange(value: string) {
        if (value == this.#repeat) return;
        this.#repeat = value;
        if (value == "minutely")
            this.#repeatPatterns = [{ key: 0, second: "0" }];
        else if (value == "hourly")
            this.#repeatPatterns = [{ key: 0, minute: "0" }];
        else if (value == "daily")
            this.#repeatPatterns = [{ key: 0, time: "00:00" }];
        else if (value == "weekly")
            this.#repeatPatterns = [{ key: 0, day: "mon", time: "00:00" }];
        else if (value == "monthly")
            this.#repeatPatterns = [{ key: 0, day: 1, time: "00:00" }];
        else if (value == "yearly")
            this.#repeatPatterns = [{ key: 0, date: undefined, time: "00:00" }];
    }

    #renderRepeatPattern(item: RepeatPattern, idx: number) {
        let label = '';
        if (this.#repeat == "minutely") label = _("At second");
        else if (this.#repeat == "hourly") label = _("At minute");
        else if (this.#repeat == "daily") label = _("Run at");
        else if (this.#repeat == "weekly" || this.#repeat == "monthly" || this.#repeat == "yearly") label = _("Run on");

        let helperTextInvalid = '';
        const min = this.#repeatPatterns[idx].minute || '';
        const validationFailedMinute = !(/^[0-9]+$/.test(min) && Number(min) <= 59 && Number(min) >= 0);
        if (this.#submitted && this.#repeat == 'hourly' && validationFailedMinute)
            helperTextInvalid = _("Minute needs to be a number between 0-59");

        const sec = this.#repeatPatterns[idx].second || '';
        const validationFailedSecond = !(/^[0-9]+$/.test(sec) && Number(sec) <= 59 && Number(sec) >= 0);
        if (this.#submitted && this.#repeat == 'minutely' && validationFailedSecond)
            helperTextInvalid = _("Second needs to be a number between 0-59");

        const monthDays = [_("1st"), _("2nd"), _("3rd"), _("4th"), _("5th"),
            _("6th"), _("7th"), _("8th"), _("9th"), _("10th"),
            _("11th"), _("12th"), _("13th"), _("14th"), _("15th"),
            _("16th"), _("17th"), _("18th"), _("19th"), _("20th"),
            _("21th"), _("22th"), _("23th"), _("24th"), _("25th"),
            _("26th"), _("27th"), _("28th"), _("29th"), _("30th"), _("31st")];

        return html`
            <div class="pf-v6-c-form__group">
                <label class="pf-v6-c-form__label">${label}</label>
                <div class="pf-v6-l-flex specific-repeat-group" data-index=${idx}>
                    ${this.#repeat == "minutely"
                        ? html`<input class="pf-v6-c-form-control delay-number" type="text" id=${this.#repeat}
                                .value=${this.#repeatPatterns[idx].second || ''}
                                @input=${(e: Event) => this.#updatePattern(idx, 'second', (e.target as HTMLInputElement).value)} />`
                        : nothing}
                    ${this.#repeat == "hourly"
                        ? html`<input class="pf-v6-c-form-control delay-number" type="text"
                                .value=${this.#repeatPatterns[idx].minute || ''}
                                @input=${(e: Event) => this.#updatePattern(idx, 'minute', (e.target as HTMLInputElement).value)} />`
                        : nothing}
                    ${this.#repeat == "daily"
                        ? html`<input class="pf-v6-c-form-control create-timer-time-picker" type="time"
                                .value=${this.#repeatPatterns[idx].time || "00:00"}
                                @change=${(e: Event) => this.#updatePattern(idx, 'time', (e.target as HTMLInputElement).value)} />`
                        : nothing}
                    ${this.#repeat == "weekly"
                        ? html`
                            <select class="pf-v6-c-form-control week-days"
                                .value=${String(this.#repeatPatterns[idx].day || 'mon')}
                                @change=${(e: Event) => this.#updatePattern(idx, 'day', (e.target as HTMLSelectElement).value)}>
                                <option value="mon">${_("Mondays")}</option>
                                <option value="tue">${_("Tuesdays")}</option>
                                <option value="wed">${_("Wednesdays")}</option>
                                <option value="thu">${_("Thursdays")}</option>
                                <option value="fri">${_("Fridays")}</option>
                                <option value="sat">${_("Saturdays")}</option>
                                <option value="sun">${_("Sundays")}</option>
                            </select>
                            <input class="pf-v6-c-form-control create-timer-time-picker" type="time"
                                .value=${this.#repeatPatterns[idx].time || "00:00"}
                                @change=${(e: Event) => this.#updatePattern(idx, 'time', (e.target as HTMLInputElement).value)} />`
                        : nothing}
                    ${this.#repeat == "monthly"
                        ? html`
                            <select class="pf-v6-c-form-control month-days"
                                .value=${String(this.#repeatPatterns[idx].day || 1)}
                                @change=${(e: Event) => this.#updatePattern(idx, 'day', (e.target as HTMLSelectElement).value)}>
                                ${monthDays.map((day, index) => html`<option value=${index + 1}>${day}</option>`)}
                            </select>
                            <input class="pf-v6-c-form-control create-timer-time-picker" type="time"
                                .value=${this.#repeatPatterns[idx].time || "00:00"}
                                @change=${(e: Event) => this.#updatePattern(idx, 'time', (e.target as HTMLInputElement).value)} />`
                        : nothing}
                    ${this.#repeat == "yearly"
                        ? html`
                            <input class="pf-v6-c-form-control" type="date"
                                .value=${this.#repeatPatterns[idx].date || ''}
                                @change=${(e: Event) => this.#updatePattern(idx, 'date', (e.target as HTMLInputElement).value)} />
                            <input class="pf-v6-c-form-control create-timer-time-picker" type="time"
                                .value=${this.#repeatPatterns[idx].time || "00:00"}
                                @change=${(e: Event) => this.#updatePattern(idx, 'time', (e.target as HTMLInputElement).value)} />`
                        : nothing}
                    ${this.#repeat !== "no"
                        ? html`<div class="pf-v6-l-flex pf-m-align-right">
                            <pf-v6-button variant="secondary" aria-label=${_("Remove")}
                                ?disabled=${this.#repeatPatterns.length == 1}
                                @click=${() => { this.#repeatPatterns = this.#repeatPatterns.filter((_, i) => i !== idx) }}>
                                <pf-v6-icon icon="minus" set="fas"></pf-v6-icon>
                            </pf-v6-button>
                            <pf-v6-button variant="secondary" aria-label=${_("Add")}
                                @click=${() => this.#addRepeatPattern()}>
                                <pf-v6-icon icon="plus" set="fas"></pf-v6-icon>
                            </pf-v6-button>
                        </div>`
                        : nothing}
                </div>
                ${helperTextInvalid
                    ? html`<div class="pf-v6-c-helper-text__item pf-m-error">${helperTextInvalid}</div>`
                    : nothing}
            </div>`;
    }

    #updatePattern(idx: number, key: string, value: string) {
        const arr = [...this.#repeatPatterns];
        (arr[idx] as any)[key] = value;
        this.#repeatPatterns = arr;
    }

    #addRepeatPattern() {
        const len = this.#repeatPatterns.length;
        if (this.#repeat == "minutely")
            this.#repeatPatterns = [...this.#repeatPatterns, { key: len, second: "0" }];
        else if (this.#repeat == "hourly")
            this.#repeatPatterns = [...this.#repeatPatterns, { key: len, minute: "0" }];
        else if (this.#repeat == "daily")
            this.#repeatPatterns = [...this.#repeatPatterns, { key: len, time: "00:00" }];
        else if (this.#repeat == "weekly")
            this.#repeatPatterns = [...this.#repeatPatterns, { key: len, day: "mon", time: "00:00" }];
        else if (this.#repeat == "monthly")
            this.#repeatPatterns = [...this.#repeatPatterns, { key: len, day: 1, time: "00:00" }];
        else if (this.#repeat == "yearly")
            this.#repeatPatterns = [...this.#repeatPatterns, { key: len, date: undefined, time: "00:00" }];
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'create-timer-dialog-button': CreateTimerDialogButton;
        'timer-dialog-element': TimerDialogElement;
    }
}
