/*
 * Copyright (C) 2017 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import { journal } from "journal";
import "journal.css";
import "cockpit-components-logs-panel.scss";

const _ = cockpit.gettext;

/* JournalOutput implements the interface expected by
   journal.renderer, and also collects the output.
 */

export class JournalOutput {
    logs: TemplateResult[] = [];
    reboot_key = 0;
    search_options: Record<string, unknown>;

    constructor(search_options?: Record<string, unknown>) {
        this.search_options = search_options || {};
    }

    onEvent(ev: Event, cursor: string, full_content: string) {
        // only consider primary mouse button for clicks
        if (ev.type === 'click') {
            if ((ev as MouseEvent).button !== 0)
                return;

            // Ignore if text is being selected - less than 3 characters most likely means misclick
            const selection = window.getSelection()?.toString() || '';
            if (selection && selection.length > 2 && full_content.indexOf(selection) >= 0)
                return;
        }

        // only consider enter button for keyboard events
        if (ev.type === 'keydown' && (ev as KeyboardEvent).key !== "Enter")
            return;

        cockpit.jump("system/logs#/" + cursor + "?parent_options=" + JSON.stringify(this.search_options));
    }

    render_line(ident: string, prio: number, message: string, count: number, time: string, entry: any): TemplateResult {
        const warning = prio < 4;
        const full_content = [time, message, ident].join("\n");

        return html`
            <div class="cockpit-logline" role="row" tabindex="0"
                data-cursor=${entry.__CURSOR}
                @click=${(ev: Event) => this.onEvent(ev, entry.__CURSOR, full_content)}
                @keydown=${(ev: Event) => this.onEvent(ev, entry.__CURSOR, full_content)}>
                <div class="cockpit-log-warning" role="cell">
                    ${warning
                        ? html`<pf-v6-icon class="ct-icon-exclamation-triangle" icon="exclamation-triangle" set="fas"></pf-v6-icon>`
                        : nothing}
                </div>
                <div class="cockpit-log-time" role="cell">${time}</div>
                <span class="cockpit-log-message" role="cell">${message}</span>
                ${count > 1
                    ? html`<div class="cockpit-log-service-container" role="cell">
                        <div class="cockpit-log-service-reduced">${ident}</div>
                        <pf-v6-badge read aria-label="${_("Occurrences")}">${count}</pf-v6-badge>
                    </div>`
                    : html`<div class="cockpit-log-service" role="cell">${ident}</div>`}
            </div>`;
    }

    render_day_header(day: string): TemplateResult {
        return html`<div class="panel-heading">${day}</div>`;
    }

    render_reboot_separator(): TemplateResult {
        return html`
            <div class="cockpit-logline" role="row">
                <div class="cockpit-log-warning" role="cell"></div>
                <span class="cockpit-log-message cockpit-logmsg-reboot" role="cell">${_("Reboot")}</span>
            </div>`;
    }

    prepend(item: TemplateResult) {
        this.logs.unshift(item);
    }

    append(item: TemplateResult) {
        this.logs.push(item);
    }

    remove_first() {
        this.logs.shift();
    }

    remove_last() {
        this.logs.pop();
    }

    limit(max: number) {
        if (this.logs.length > max)
            this.logs = this.logs.slice(0, max);
    }
}

@customElement('cockpit-logs-panel')
export class LogsPanel extends LitElement {
    @property({ attribute: false }) accessor match: any;
    @property({ type: Number }) accessor max = 10;
    @property({ attribute: false }) accessor search_options: Record<string, unknown> = {};
    @property() accessor goto_url = '';
    @property() accessor title = '';
    @property({ attribute: false }) accessor emptyMessage: TemplateResult[] = [];

    @state() accessor #logs: TemplateResult[] = [];
    #journalctl: any = null;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();

        this.#journalctl = journal.journalctl(this.match, { count: this.max });
        const out = new JournalOutput(this.search_options);
        const render = journal.renderer(out);

        this.#journalctl.stream((entries: any[]) => {
            for (let i = 0; i < entries.length; i++)
                render.prepend(entries[i]);
            render.prepend_flush();
            // "max + 1" since there is always a date header and we
            // want to show "max" entries below it.
            out.limit(this.max + 1);
            this.#logs = [...out.logs];
        });
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        if (this.#journalctl)
            this.#journalctl.stop();
    }

    override render() {
        const hasLogs = this.#logs.length > 0;
        const actions = (hasLogs && this.goto_url)
            ? html`<pf-v6-button variant="secondary"
                @click=${() => cockpit.jump(this.goto_url)}>${_("View all logs")}</pf-v6-button>`
            : nothing;

        return html`
            <div class="pf-v6-c-card pf-m-plain cockpit-log-panel">
                <div class="pf-v6-c-card__header">
                    <div class="pf-v6-c-card__title"><h2 class="pf-v6-c-card__title-text">${this.title}</h2></div>
                    <div class="pf-v6-c-card__actions">${actions}</div>
                </div>
                <div class="pf-v6-c-card__body ${(!hasLogs && this.emptyMessage.length) ? 'empty-message' : 'contains-list'}">
                    ${hasLogs ? this.#logs : this.emptyMessage}
                </div>
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-logs-panel': LogsPanel;
    }
}
