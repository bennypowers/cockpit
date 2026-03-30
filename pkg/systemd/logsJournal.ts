/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { journal } from "journal";
import { superuser } from "superuser";

import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import { JournalOutput } from "cockpit-components-logs-panel.js";
import '../lib/cockpit-components-empty-state.js';

import { getGrepFiltersFromOptions, getFilteredQuery } from "./logsHelpers.js";

superuser.reload_page_on_change();

const _ = cockpit.gettext;
const QUERY_MORE = 1000;
const QUERY_COUNT = 5000;

@customElement('journal-box')
export class JournalBox extends LitElement {
    @property({ type: Boolean }) accessor dataFollowing = true;
    @property() accessor defaultSince = '';
    @property({ attribute: false }) accessor currentIdentifiers: string[] = [];
    @property({ attribute: false }) accessor setCurrentIdentifiers: any = null;
    @property({ attribute: false }) accessor setFilteredQuery: any = null;
    @property({ type: Boolean }) accessor updateIdentifiersList = true;
    @property({ attribute: false }) accessor setUpdateIdentifiersList: any = null;

    @state() accessor #cursor: string | undefined = undefined;
    @state() accessor #loading = true;
    @state() accessor #logs: TemplateResult[] = [];
    @state() accessor #streamFinished = false;
    @state() accessor #didntReachStart = true;
    @state() accessor #error: string | undefined = undefined;

    #followingProcs: any[] = [];
    #procs: any[] = [];
    #out!: JournalOutput;
    #renderer: any = null;
    #match: any[] = [];
    #options: any = {};

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#options = cockpit.location.options;
        cockpit.addEventListener("locationchanged", () => this.#updateQuery());
        this.#updateQuery();
    }

    override updated(changedProperties: Map<string, unknown>) {
        if (changedProperties.has('dataFollowing')) {
            if (this.dataFollowing) {
                const cursor = document.querySelector(".cockpit-logline");
                if (cursor)
                    this.#follow(cursor.getAttribute("data-cursor") || undefined);
                else
                    this.#follow();
            } else {
                this.#stopFollowing();
            }
        }
    }

    #updateQuery() {
        this.#stop();
        this.#options = cockpit.location.options;
        this.#match = getGrepFiltersFromOptions({ options: this.#options })[1];
        const { dataFollowing, defaultSince, updateIdentifiersList, setFilteredQuery } = this;
        const { priority, grep, boot, since, until } = this.#options;
        let last = dataFollowing ? null : 1;
        let count = 0;
        let oldest: string | null = null;
        const all = boot === undefined && since === undefined && until === undefined;

        this.#out = new JournalOutput(this.#options);
        this.#renderer = journal.renderer(this.#out);

        const tags_match: string[] = [];
        this.#match.forEach((field: string) => {
            if (!field.startsWith("SYSLOG_IDENTIFIER"))
                tags_match.push(field);
        });

        const journalctlOptions = {
            boot, follow: false, grep, priority, reverse: true,
            since: since || defaultSince, until
        };

        setFilteredQuery(getFilteredQuery({ match: this.#match, options: journalctlOptions }));

        if (updateIdentifiersList)
            this.#loadServiceFilters(tags_match, journalctlOptions);

        this.#loading = true;
        this.#didntReachStart = false;
        this.#streamFinished = false;
        this.#logs = [];

        const promise = journal.journalctl(this.#match, journalctlOptions)
            .fail((error: any) => this.#queryError(error))
            .stream((entries: any[]) => {
                if (!last) {
                    last = entries[0].__CURSOR;
                    this.#follow(last as string);
                }
                count += entries.length;
                this.#appendEntries(entries);
                oldest = entries[entries.length - 1].__CURSOR;
                if (count >= QUERY_COUNT) {
                    this.#didntReachStart = true;
                    this.#cursor = oldest!;
                    promise.stop();
                }
            })
            .done(() => {
                this.#streamFinished = true;
                if (!last && !promise.stopped) {
                    const opts = { boot, count: 0, follow: true, grep, priority, since, until };
                    this.#followingProcs.push(journal.journalctl(this.#match, opts)
                        .fail((error: any) => this.#queryError(error))
                        .stream((entries: any[]) => this.#prependEntries(entries)));
                }
                if (!all) {
                    this.#didntReachStart = true;
                    this.#cursor = oldest ?? undefined;
                }
            })
            .always(() => { this.#loading = false });
        this.#procs.push(promise);
    }

    #queryError(error: any) {
        this.#error = cockpit.message(error);
    }

    #prependEntries(entries: any[]) {
        for (let i = 0; i < entries.length; i++) {
            const serviceTag = entries[i].SYSLOG_IDENTIFIER;
            this.#renderer.prepend(entries[i]);
            if (serviceTag && !this.currentIdentifiers?.includes(serviceTag))
                this.setCurrentIdentifiers((identifiers: string[]) => {
                    if (!identifiers.includes(serviceTag))
                        return [...identifiers, serviceTag];
                    return identifiers;
                });
        }
        this.#renderer.prepend_flush();
        this.#logs = [...this.#out.logs];
        this.#loading = false;
    }

    #appendEntries(entries: any[]) {
        for (let i = 0; i < entries.length; i++)
            this.#renderer.append(entries[i]);
        this.#renderer.append_flush();
        this.#logs = [...this.#out.logs];
        this.#loading = false;
    }

    #follow(cursor?: string) {
        const { priority, until, grep } = this.#options;
        const opts = { count: 0, cursor: cursor || null, follow: true, grep, priority, until };
        this.#followingProcs.push(journal.journalctl(this.#match, opts)
            .fail((error: any) => this.#queryError(error))
            .stream((entries: any[]) => {
                if (entries[0].__CURSOR == cursor) entries.shift();
                this.#prependEntries(entries);
            }));
    }

    #loadServiceFilters(match: string[], options: any) {
        const currentServices = new Set<string>();
        const service_options = Object.assign({ output: "verbose" }, options);
        let cmd = journal.build_cmd(match, service_options);
        cmd = cmd.map((i: string) => i.replaceAll(" ", "\\ ")).join(" ");
        cmd = "set -o pipefail; " + cmd + " | grep SYSLOG_IDENTIFIER= | sort -u";
        cockpit.spawn(["/bin/bash", "-ec", cmd], { superuser: "try", err: "message" })
            .then((entries: string) => {
                entries.split("\n").forEach(entry => {
                    if (entry) currentServices.add(entry.substring(entry.indexOf('=') + 1));
                });
            })
            .catch((e: any) => { if (e.message) console.log("Failed to load services:", e.message) })
            .finally(() => this.setCurrentIdentifiers(Array.from(currentServices)));
    }

    #stop() {
        this.#procs.forEach(proc => proc.stop());
        this.#followingProcs.forEach(proc => proc.stop());
    }

    #stopFollowing() {
        this.#followingProcs.forEach(proc => proc.stop());
    }

    override render() {
        const noLogs = !this.#logs.length;
        const error = this.#error
            ? html`<pf-v6-alert variant="danger" inline
                    @close=${() => { this.#error = undefined }}>
                <span slot="header">${_("Failed to fetch logs")}</span>
                ${this.#error}
            </pf-v6-alert>`
            : nothing;

        if (!this.#logs.length && this.#loading)
            return html`${error}<cockpit-empty-state loading title=${_("Loading...")}></cockpit-empty-state>`;

        if (!this.#logs.length && !this.#didntReachStart && this.#streamFinished) {
            return html`
                <div id="start-box" class="journal-start">
                    ${error}
                    <cockpit-empty-state icon="exclamation-circle" title=${_("No logs found")}>
                        ${_("Can not find any logs using the current combination of filters.")}
                        <span slot="actions">
                            <a href="#" class="pf-v6-c-button pf-m-link" @click=${(ev: Event) => { ev.preventDefault(); cockpit.location.go('/') }}>
                                ${_("Clear all filters")}
                            </a>
                        </span>
                    </cockpit-empty-state>
                </div>`;
        }

        const loadEarlier = this.#didntReachStart
            ? html`<cockpit-empty-state
                    icon=${noLogs ? "exclamation-circle" : ""}
                    title=${noLogs ? _("No logs found") : ""}>
                    ${noLogs ? _("You may try to load older entries.") : ""}
                    <span slot="actions">
                        <pf-v6-button variant="primary" ?loading=${this.#loading}
                            @click=${() => this.#loadEarlierEntries()}>
                            ${_("Load earlier entries")}
                        </pf-v6-button>
                    </span>
                </cockpit-empty-state>`
            : nothing;

        return html`
            ${error}
            ${this.#logs.length
                ? html`<div id="journal-logs" class="panel panel-default cockpit-log-panel" role="table">${this.#logs}</div>`
                : nothing}
            <div id="start-box" class="journal-start">${loadEarlier}</div>`;
    }

    #loadEarlierEntries() {
        let count = 0;
        this.#loading = true;
        const { priority, grep } = this.#options;
        const opts = { cursor: this.#cursor, follow: false, grep, priority, reverse: true };
        this.#didntReachStart = false;
        const promise = journal.journalctl(this.#match, opts)
            .fail((error: any) => this.#queryError(error))
            .stream((entries: any[]) => {
                if (entries[0].__CURSOR == this.#cursor) entries.shift();
                count += entries.length;
                this.#appendEntries(entries);
                if (count >= QUERY_MORE) {
                    const stopped = entries[entries.length - 1].__CURSOR;
                    this.#didntReachStart = true;
                    this.#cursor = stopped;
                    this.#loading = false;
                    promise.stop();
                }
            })
            .done(() => { this.#streamFinished = true; this.#loading = false });
        this.#procs.push(promise);
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'journal-box': JournalBox;
    }
}
