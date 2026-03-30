/*
 * Copyright (C) 2017 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import { StorageButton } from "./storage-controls.js";
import { block_name, mdraid_name, lvol_name, format_delay } from "./utils.js";

const _ = cockpit.gettext;

const descriptions: Record<string, string> = {
    'ata-smart-selftest': _("SMART self-test of $target"),
    'drive-eject': _("Ejecting $target"),
    'encrypted-unlock': _("Unlocking $target"),
    'encrypted-lock': _("Locking $target"),
    'encrypted-modify': _("Modifying $target"),
    'encrypted-resize': _("Resizing $target"),
    'swapspace-start': _("Starting swapspace $target"),
    'swapspace-stop': _("Stopping swapspace $target"),
    'filesystem-mount': _("Mounting $target"),
    'filesystem-unmount': _("Unmounting $target"),
    'filesystem-modify': _("Modifying $target"),
    'filesystem-resize': _("Resizing $target"),
    'filesystem-check': _("Checking $target"),
    'filesystem-repair': _("Repairing $target"),
    'format-erase': _("Erasing $target"),
    'format-mkfs': _("Creating filesystem on $target"),
    'loop-setup': _("Setting up loop device $target"),
    'partition-modify': _("Modifying $target"),
    'partition-delete': _("Deleting $target"),
    'partition-create': _("Creating partition $target"),
    cleanup: _("Cleaning up for $target"),
    'ata-secure-erase': _("Securely erasing $target"),
    'ata-enhanced-secure-erase': _("Very securely erasing $target"),
    'md-raid-stop': _("Stopping MDRAID device $target"),
    'md-raid-start': _("Starting MDRAID device $target"),
    'md-raid-fault-device': _("Marking $target as faulty"),
    'md-raid-remove-device': _("Removing $target from MDRAID device"),
    'md-raid-create': _("Creating MDRAID device $target"),
    'mdraid-check-job': _("Checking MDRAID device $target"),
    'mdraid-repair-job': _("Checking and repairing MDRAID device $target"),
    'mdraid-recover-job': _("Recovering MDRAID device $target"),
    'mdraid-sync-job': _("Synchronizing MDRAID device $target"),
    'lvm-lvol-delete': _("Deleting $target"),
    'lvm-lvol-activate': _("Activating $target"),
    'lvm-lvol-deactivate': _("Deactivating $target"),
    'lvm-lvol-snapshot': _("Creating snapshot of $target"),
    'lvm-vg-create': _("Creating LVM2 volume group $target"),
    'lvm-vg-delete': _("Deleting LVM2 volume group $target"),
    'lvm-vg-add-device': _("Adding physical volume to $target"),
    'lvm-vg-rem-device': _("Removing physical volume from $target"),
    'lvm-vg-empty-device': _("Emptying $target"),
    'lvm-vg-create-volume': _("Creating logical volume $target"),
    'lvm-vg-rename': _("Renaming $target"),
    'lvm-vg-resize': _("Resizing $target"),
};

function make_description(client: any, job: any) {
    let fmt = descriptions[job.Operation];
    if (!fmt) fmt = _("Operation '$operation' on $target");

    const target = job.Objects.map(function(path: string) {
        if (client.blocks[path])
            return block_name(client.blocks[client.blocks[path].CryptoBackingDevice] || client.blocks[path]);
        else if (client.mdraids[path])
            return mdraid_name(client.mdraids[path]);
        else if (client.vgroups[path])
            return client.vgroups[path].Name;
        else if (client.lvols[path])
            return lvol_name(client.lvols[path]);
        else
            return _("unknown target");
    }).join(", ");

    return cockpit.format(fmt, { operation: job.Operation, target });
}

function render_job_row(client: any, job: any, now: number): TemplateResult {
    let remaining = null;
    if (job.ExpectedEndTime > 0) {
        const d = job.ExpectedEndTime / 1000 - now;
        if (d > 0) remaining = format_delay(d);
    }

    return html`
        <div class="pf-v6-c-data-list__item">
            <div class="pf-v6-c-data-list__item-row">
                <div class="pf-v6-c-data-list__cell" style="flex: none">
                    <span class="pf-v6-c-spinner pf-m-lg" role="progressbar"></span>
                </div>
                <div class="pf-v6-c-data-list__cell job-description" style="flex: none">
                    ${make_description(client, job)}
                </div>
                <div class="pf-v6-c-data-list__cell" style="flex: none">
                    ${job.ProgressValid ? (job.Progress * 100).toFixed() + "%" : nothing}
                </div>
                <div class="pf-v6-c-data-list__cell" style="flex: none">
                    ${remaining}
                </div>
                <div class="pf-v6-c-data-list__cell" style="flex: none; margin-left: auto">
                    ${job.Cancelable
                        ? StorageButton({ onClick: () => job.Cancel({}), children: _("Cancel") })
                        : nothing}
                </div>
            </div>
        </div>`;
}

@customElement('storaged-jobs-panel')
export class JobsPanelElement extends LitElement {
    @property({ attribute: false }) accessor client: any = null;
    @property() accessor path = '';

    #reminder: number | null = null;

    override createRenderRoot() { return this; }

    override disconnectedCallback() {
        super.disconnectedCallback();
        if (this.#reminder) {
            window.clearTimeout(this.#reminder);
            this.#reminder = null;
        }
    }

    override render() {
        if (!this.client) return nothing;

        const path_jobs = this.client.path_jobs[this.path] || [];
        const server_now = new Date().getTime() + this.client.time_offset;

        const job_is_stable = (job: any) => {
            const age_ms = server_now - job.StartTime / 1000;
            if (age_ms >= 2000) return true;
            if (job.ExpectedEndTime > 0 && (job.ExpectedEndTime / 1000 - server_now) >= 2000) return true;
            return false;
        };

        let jobs: any[] = [];
        let have_reminder = false;
        for (const j of path_jobs) {
            if (job_is_stable(j)) {
                jobs.push(j);
            } else if (!have_reminder) {
                if (this.#reminder) window.clearTimeout(this.#reminder);
                this.#reminder = window.setTimeout(() => this.requestUpdate(), 1000);
                have_reminder = true;
            }
        }

        if (jobs.length === 0) return nothing;

        jobs = jobs.sort((a, b) => a.StartTime - b.StartTime);

        return html`
            <div class="pf-v6-c-card__body contains-list">
                <div class="pf-v6-c-data-list pf-m-compact" aria-label=${_("Jobs")}>
                    ${jobs.map(j => render_job_row(this.client, j, server_now))}
                </div>
            </div>`;
    }
}

// Convenience function for use in templates (called from pages.ts StorageCard)
export function JobsPanel({ client, path }: { client: any, path: string }): TemplateResult {
    return html`<storaged-jobs-panel .client=${client} path=${path || nothing}></storaged-jobs-panel>`;
}

export function job_progress_wrapper(client: any, path1: string, path2: string) {
    return function(vals: any, progress_callback: any, action_function: any) {
        function client_changed() {
            const jobs = client.path_jobs[path1] || client.path_jobs[path2];
            if (jobs && jobs.length > 0) {
                const job = jobs[0];
                let desc = make_description(client, job);
                if (job.ProgressValid)
                    desc += cockpit.format(" ($0%)", (job.Progress * 100).toFixed());
                progress_callback(desc, job.Cancelable ? () => job.Cancel({}) : null);
            } else {
                progress_callback(null, null);
            }
        }

        client.addEventListener("changed", client_changed);
        return action_function(vals, progress_callback)
            .finally(() => { client.removeEventListener("changed", client_changed) });
    };
}

declare global {
    interface HTMLElementTagNameMap {
        'storaged-jobs-panel': JobsPanelElement;
    }
}
