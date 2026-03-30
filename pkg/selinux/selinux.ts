/*
 * Copyright (C) 2016 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import 'cockpit-dark-theme'; // once per page

import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import '../lib/patternfly/patternfly-6-cockpit.scss';

import * as troubleshootClient from "./setroubleshoot-client.js";
import * as selinuxClient from "./selinux-client.js";
import { superuser } from 'superuser';
import * as timeformat from 'timeformat';

import '../lib/dialogs.js';
import '../lib/cockpit-components-empty-state.js';
import '../lib/cockpit-components-modifications.js';

import "./setroubleshoot.scss";

const _ = cockpit.gettext;

cockpit.translate();
superuser.reload_page_on_change();

// --- Types ---

interface FixState {
    plugin: string;
    running: boolean;
    result: string | null;
    success: boolean;
}

interface PluginAnalysis {
    analysisId: string;
    ifText: string;
    thenText: string;
    doText: string;
    fixable: boolean;
    fix?: FixState | null;
}

interface AlertDetails {
    localId: string;
    summary: string;
    reportCount: number;
    firstSeen: number;
    lastSeen: number;
    level: string;
    pluginAnalysis: PluginAnalysis[];
    auditEvent: string[];
}

interface AlertEntry {
    key: string;
    description: string;
    count: number;
    details: AlertDetails | null | undefined;
}

// --- Main page element ---

@customElement('selinux-page')
export class SELinuxPage extends LitElement {
    @state() accessor #connected = false;
    @state() accessor #connecting: number | null = null;
    @state() accessor #error: string | null = null;
    @state() accessor #entries: AlertEntry[] = [];
    @state() accessor #selinuxStatus: any = {};
    @state() accessor #selinuxStatusError: string | undefined;
    @state() accessor #selected: Record<string, boolean> = {};
    @state() accessor #expandedRow: string | null = null;
    @state() accessor #expandedTab = 0;

    #client = troubleshootClient.client;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#selinuxStatus = selinuxClient.init((status: any, errorMessage?: string) => {
            this.#selinuxStatus = status;
            if (errorMessage !== undefined)
                this.#selinuxStatusError = errorMessage;
        });
        this.#tryConnect();
    }

    #tryConnect() {
        if (this.#connecting !== null) return;

        this.#connecting = window.setTimeout(() => {
            if (this.#connecting !== null)
                this.#error = _("Not connected");
        }, 5000);

        this.#client.init()
            .then(() => {
                this.#connected = true;
                window.clearTimeout(this.#connecting!);
                this.#connecting = null;
                this.#error = null;
                this.#client.handleAlert((_level: string, localId: string) => {
                    this.#getAlertDetails(localId);
                });
                this.#client.getAlerts()
                    .then((entries: any[]) => {
                        for (const e of entries)
                            this.#maybeUpdateAlert(e.localId, e.summary, e.reportCount, undefined);
                        Promise.all(entries.map(e => this.#getAlertDetails(e.localId)));
                    })
                    .catch(() => {
                        console.error("Unable to get setroubleshootd messages");
                        this.#connected = false;
                    });
            })
            .catch(() => {
                this.#connected = false;
                window.clearTimeout(this.#connecting!);
                this.#connecting = null;
            });
    }

    #maybeUpdateAlert(localId: string, description: string | undefined, count: number | undefined, details: AlertDetails | null | undefined) {
        const entries = [...this.#entries];
        for (let idx = entries.length - 1; idx >= 0; --idx) {
            if (entries[idx].key == localId) {
                if (description === undefined || count === undefined) {
                    entries[idx] = { ...entries[idx], details };
                    this.#entries = entries;
                    return;
                }
                if (entries[idx].count <= count!) {
                    if (details !== undefined || entries[idx].count < count!)
                        entries[idx] = { ...entries[idx], details, description: description!, count: count! };
                    else
                        entries[idx] = { ...entries[idx], description: description!, count: count! };
                }
                this.#entries = entries;
                return;
            }
        }
        this.#entries = [...entries, { key: localId, description: description!, count: count!, details }];
    }

    async #getAlertDetails(id: string) {
        try {
            const details = await this.#client.getAlert(id);
            this.#maybeUpdateAlert(id, details.summary, details.reportCount, details);
        } catch {
            this.#maybeUpdateAlert(id, undefined, undefined, null);
        }
    }

    #runFix(alertId: string, analysisId: string, fixIdx: number, runCommand: string | null) {
        const entries = [...this.#entries];
        const idx = entries.findIndex(e => e.key == alertId);
        if (idx < 0) return;

        const details = { ...entries[idx].details! };
        const analysis = [...details.pluginAnalysis];
        analysis[fixIdx] = { ...analysis[fixIdx], fix: { plugin: analysisId, running: true, result: null, success: false } };
        details.pluginAnalysis = analysis;
        entries[idx] = { ...entries[idx], details };
        this.#entries = entries;

        const promise = runCommand
            ? cockpit.script(runCommand, { err: "message", superuser: "require" })
            : this.#client.runFix(alertId, analysisId);

        promise
            .then((output: string) => {
                this.#updateFix(idx, fixIdx, analysisId, false, output, true);
                selinuxClient.getModifications((status: any) => { this.#selinuxStatus = status });
            })
            .catch((error: any) => {
                this.#updateFix(idx, fixIdx, analysisId, false, error.toString(), false);
            });
    }

    #updateFix(entryIdx: number, fixIdx: number, analysisId: string, running: boolean, result: string, success: boolean) {
        const entries = [...this.#entries];
        const details = { ...entries[entryIdx].details! };
        const analysis = [...details.pluginAnalysis];
        analysis[fixIdx] = { ...analysis[fixIdx], fix: { plugin: analysisId, running, result, success } };
        details.pluginAnalysis = analysis;
        entries[entryIdx] = { ...entries[entryIdx], details };
        this.#entries = entries;
    }

    async #deleteAlert(alertId: string) {
        try {
            await this.#client.deleteAlert(alertId);
            this.#entries = this.#entries.filter(e => e.key !== alertId);
            this.#selected = { ...this.#selected, [alertId]: false };
        } catch (error: any) {
            this.#error = error.toString();
        }
    }

    #changeSelinuxMode(newMode: boolean) {
        selinuxClient.setEnforcing(newMode).then(
            () => { this.#selinuxStatus = { ...this.#selinuxStatus, enforcing: newMode } },
            (error: any) => {
                this.#selinuxStatusError = cockpit.format(_("Error while setting SELinux mode: '$0'"), error.message);
            }
        );
    }

    // --- Render ---

    override render() {
        if (this.#selinuxStatus.enabled === false)
            return html`<cockpit-empty-state icon="exclamation-circle"
                            title=${_("SELinux is disabled on the system")}>
                         </cockpit-empty-state>`;

        return html`
            ${this.#error ? html`
                <pf-v6-alert-group>
                    <pf-v6-alert variant="danger"
                        @close=${() => { this.#error = null }}>
                        ${this.#error}
                    </pf-v6-alert>
                </pf-v6-alert-group>
            ` : nothing}

            <pf-v6-page class="pf-m-no-sidebar">
                <pf-v6-page-main>
                    ${this.#renderStatus()}
                </pf-v6-page-main>
                <pf-v6-page-main>
                    <div class="pf-v6-l-stack pf-m-gutter">
                        ${this.#renderModifications()}
                        ${this.#renderTroubleshooting()}
                    </div>
                </pf-v6-page-main>
            </pf-v6-page>`;
    }

    #renderStatus() {
        const status = this.#selinuxStatus;
        const errorAlert = this.#selinuxStatusError
            ? html`<pf-v6-alert variant="danger"
                        @close=${() => { this.#selinuxStatusError = undefined }}>
                       ${this.#selinuxStatusError}
                   </pf-v6-alert>`
            : nothing;

        if (status.enabled === undefined)
            return html`${errorAlert}<h3>${_("SELinux system status is unknown.")}</h3>`;

        if (!status.enabled)
            return html`${errorAlert}<h3>${_("SELinux is disabled on the system.")}</h3>`;

        const configUnknown = status.configEnforcing === undefined;
        let note: string | null = null;
        if (configUnknown)
            note = _("The configured state is unknown, it might change on the next boot.");
        else if (status.enforcing !== status.configEnforcing)
            note = _("Setting deviates from the configured state and will revert on the next boot.");

        return html`
            <div class="pf-v6-l-stack pf-m-gutter selinux-policy-ct">
                <div class="pf-v6-l-flex pf-m-align-items-center" style="gap: var(--pf-v6-global--spacer--md)">
                    <h2>${_("SELinux policy")}</h2>
                    <pf-v6-switch ?checked=${status.enforcing}
                        label=${_("Enforcing")}
                        @change=${(e: Event) => this.#changeSelinuxMode((e.target as any).checked)}>
                    </pf-v6-switch>
                </div>
                ${note ? html`<p>
                    <pf-v6-icon icon="info-circle" set="fas" style="color: var(--pf-v6-global--info-color--100)"></pf-v6-icon>
                    ${note}
                </p>` : nothing}
                ${errorAlert}
            </div>`;
    }

    #renderModifications() {
        const s = this.#selinuxStatus;
        return html`
            <cockpit-modifications
                title=${_("System modifications")}
                .permitted=${s.permitted || []}
                .shell=${"semanage import <<EOF\n" + (s.shell || "").trim() + "\nEOF"}
                .ansible=${s.ansible || ""}
                .entries=${s.modifications || []}
                .failed=${s.failed ? _("Error running semanage to discover system modifications") : null}>
            </cockpit-modifications>`;
    }

    #renderTroubleshooting() {
        const title = _("SELinux access control errors");
        let selectedCnt = 0;
        for (const k in this.#selected) if (this.#selected[k]) selectedCnt++;

        let content;
        if (!this.#connected) {
            content = this.#connecting !== null
                ? html`<cockpit-empty-state loading>${_("Connecting to SETroubleshoot daemon...")}</cockpit-empty-state>`
                : html`<cockpit-empty-state icon="info-circle">${_("Install setroubleshoot-server to troubleshoot SELinux events.")}</cockpit-empty-state>`;
        } else if (this.#entries.length === 0) {
            content = html`<p>${_("No SELinux alerts.")}</p>`;
        } else {
            content = html`
                <pf-v6-table compact id="selinux-alerts" aria-label=${title}>
                    <pf-v6-tbody>
                        ${this.#entries.map((itm, index) => this.#renderAlertRow(itm, index))}
                    </pf-v6-tbody>
                </pf-v6-table>`;
        }

        return html`
            <pf-v6-card variant="plain">
                <div slot="header" class="pf-v6-l-flex pf-m-justify-content-space-between pf-m-align-items-center">
                    <h2 slot="title">${title}</h2>
                    ${this.#connected ? html`
                        <pf-v6-button variant="danger" class="selinux-alert-dismiss"
                            ?disabled=${!selectedCnt}
                            @click=${() => { for (const k in this.#selected) if (this.#selected[k]) this.#deleteAlert(k) }}>
                            ${selectedCnt
                                ? cockpit.format(cockpit.ngettext("Dismiss $0 alert", "Dismiss $0 alerts", selectedCnt), selectedCnt)
                                : _("Dismiss selected alerts")}
                        </pf-v6-button>` : nothing}
                </div>
                ${content}
            </pf-v6-card>`;
    }

    #renderAlertRow(itm: AlertEntry, index: number) {
        const rowId = itm.details?.localId ?? String(index);
        const isExpanded = this.#expandedRow === rowId;
        const isSelected = this.#selected[rowId] || false;
        const isCritical = itm.details?.level === "red";

        return html`
            <pf-v6-tr>
                <pf-v6-td style="width: 30px">
                    ${itm.details ? html`
                        <input type="checkbox" .checked=${isSelected}
                            @change=${(e: Event) => {
                                this.#selected = { ...this.#selected, [rowId]: (e.target as HTMLInputElement).checked };
                            }} />
                    ` : nothing}
                </pf-v6-td>
                <pf-v6-td style="width: 30px">
                    ${isCritical ? html`<pf-v6-icon icon="exclamation-triangle" set="fas"
                        style="color: var(--pf-v6-global--warning-color--100)"></pf-v6-icon>` : nothing}
                </pf-v6-td>
                <pf-v6-td @click=${() => { this.#expandedRow = isExpanded ? null : rowId; this.#expandedTab = 0 }}
                    style="cursor: pointer">
                    ${itm.description}
                </pf-v6-td>
                <pf-v6-td class="pf-v6-c-table__action">
                    ${itm.count > 1 ? html`<pf-v6-badge>${itm.count}</pf-v6-badge>` : nothing}
                </pf-v6-td>
            </pf-v6-tr>
            ${isExpanded ? html`
                <pf-v6-tr class="pf-v6-c-table__expandable-row pf-m-expanded">
                    <pf-v6-td colspan="4">${this.#renderAlertDetail(itm)}</pf-v6-td>
                </pf-v6-tr>
            ` : nothing}`;
    }

    #renderAlertDetail(itm: AlertEntry) {
        let listingDetail = '';
        if (itm.details && 'firstSeen' in itm.details) {
            if (itm.details.reportCount >= 2)
                listingDetail = cockpit.format(_("Occurred between $0 and $1"),
                    timeformat.dateTime(itm.details.firstSeen), timeformat.dateTime(itm.details.lastSeen));
            else
                listingDetail = cockpit.format(_("Occurred $0"), timeformat.dateTime(itm.details.firstSeen));
        }

        return html`
            ${listingDetail ? html`<p class="ct-listing-panel-caption">${listingDetail}</p>` : nothing}
            <pf-v6-tabs>
                <pf-v6-tab slot="tab" ?active=${this.#expandedTab === 0}
                    @click=${() => { this.#expandedTab = 0 }}>${_("Solutions")}</pf-v6-tab>
                <pf-v6-tab slot="tab" ?active=${this.#expandedTab === 1}
                    @click=${() => { this.#expandedTab = 1 }}>${_("Audit log")}</pf-v6-tab>
            </pf-v6-tabs>
            <div style="padding: var(--pf-v6-global--spacer--md)">
                ${this.#expandedTab === 0 ? this.#renderSolutions(itm) : nothing}
                ${this.#expandedTab === 1 ? this.#renderAuditLog(itm) : nothing}
            </div>`;
    }

    #renderSolutions(itm: AlertEntry) {
        if (!itm.details)
            return itm.details === undefined
                ? html`<cockpit-empty-state loading title=${_("Waiting for details...")}></cockpit-empty-state>`
                : html`<cockpit-empty-state icon="exclamation-circle" title=${_("Unable to get alert details.")}></cockpit-empty-state>`;

        return html`
            <div class="pf-v6-l-stack pf-m-gutter">
                ${itm.details.pluginAnalysis.map((analysis, fixIdx) => {
                    let fixable = analysis.fixable;
                    let fixit_command: string | null = null;
                    if (!fixable && analysis.doText?.startsWith("setsebool") && analysis.doText.indexOf("\n") < 0) {
                        fixable = true;
                        fixit_command = analysis.doText;
                    }

                    return html`
                        <div class="selinux-details" data-solution-id=${fixIdx}>
                            <div>
                                <span>${analysis.ifText}</span>
                                <div>${analysis.thenText}</div>
                                <pf-v6-expandable-section toggle-text=${_("solution details")}>
                                    ${this.#renderDoText(analysis.doText)}
                                </pf-v6-expandable-section>
                                ${this.#renderFixStatus(analysis)}
                            </div>
                            ${fixable && !analysis.fix ? html`
                                <div class="setroubleshoot-listing-action">
                                    <pf-v6-button variant="secondary"
                                        @click=${() => this.#runFix(itm.key, analysis.analysisId, fixIdx, fixit_command)}>
                                        ${_("Apply this solution")}
                                    </pf-v6-button>
                                </div>
                            ` : !fixable ? html`
                                <div class="setroubleshoot-listing-action">
                                    <span>${_("Unable to apply this solution automatically")}</span>
                                </div>
                            ` : nothing}
                        </div>
                        ${fixIdx < itm.details!.pluginAnalysis.length - 1 ? html`<hr />` : nothing}`;
                })}
            </div>`;
    }

    #renderDoText(doText: string) {
        if (!doText) return nothing;
        if (doText.indexOf("\n") < 0)
            return html`<pre><code>${doText}</code></pre>`;

        const parts: Array<{ type: 'text' | 'code', content: string }> = [];
        const lines = doText.split("\n");
        let lastCommand = false;
        for (const l of lines) {
            if (l.startsWith("#")) {
                if (lastCommand) parts[parts.length - 1].content += "\n" + l.substring(2);
                else parts.push({ type: 'code', content: l.substring(2) });
                lastCommand = true;
            } else {
                parts.push({ type: 'text', content: l });
                lastCommand = false;
            }
        }
        return parts.map(p => p.type === 'code'
            ? html`<pre><code>${p.content}</code></pre>`
            : html`<span>${p.content}</span>`);
    }

    #renderFixStatus(analysis: PluginAnalysis) {
        if (!analysis.fix || analysis.fix.plugin !== analysis.analysisId) return nothing;
        if (analysis.fix.running)
            return html`<div><span class="pf-v6-c-spinner pf-m-sm" role="progressbar"></span> ${_("Applying solution...")}</div>`;
        if (analysis.fix.success)
            return html`<pf-v6-alert variant="success" inline>${_("Solution applied successfully")} ${analysis.fix.result}</pf-v6-alert>`;
        return html`<pf-v6-alert variant="danger" inline>${_("Solution failed")} ${analysis.fix.result}</pf-v6-alert>`;
    }

    #renderAuditLog(itm: AlertEntry) {
        if (!itm.details)
            return itm.details === undefined
                ? html`<cockpit-empty-state loading title=${_("Waiting for details...")}></cockpit-empty-state>`
                : html`<cockpit-empty-state icon="exclamation-circle" title=${_("Unable to get alert details.")}></cockpit-empty-state>`;

        return html`<div class="setroubleshoot-log">
            ${itm.details.auditEvent.map(line => html`<div>${line}</div>`)}
        </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'selinux-page': SELinuxPage;
    }
}
