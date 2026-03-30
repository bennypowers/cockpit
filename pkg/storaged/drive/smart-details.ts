/*
 * Copyright (C) 2025 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, nothing, type TemplateResult } from 'lit';

import { format_temperature } from "../utils.js";
import { StorageCard, StorageDescription } from "../pages.js";
import { StorageBarMenu, StorageMenuItem } from "../storage-controls.js";

const _ = cockpit.gettext;

const selftestStatusDescription: Record<string, string> = {
    // Shared values
    success: _("Successful"),
    aborted: _("Aborted"),
    inprogress: _("In progress"),

    // SATA special values
    interrupted: _("Interrupted"),
    fatal: _("Did not complete"),
    error_unknown: _("Failed (Unknown)"),
    error_electrical: _("Failed (Electrical)"),
    error_servo: _("Failed (Servo)"),
    error_read: _("Failed (Read)"),
    error_handling: _("Failed (Damaged)"),

    // NVMe special values
    ctrl_reset: _("Aborted by a Controller Level Reset"),
    ns_removed: _("Aborted due to a removal of a namespace from the namespace inventory"),
    aborted_format: _("Aborted due to the processing of a Format NVM command"),
    fatal_error: _("A fatal error occurred during the self-test operation"),
    unknown_seg_fail: _("Completed with a segment that failed and the segment that failed is not known"),
    known_seg_fail: _("Completed with one or more failed segments"),
    aborted_unknown: _("Aborted for unknown reason"),
    aborted_sanitize: _("Aborted due to a sanitize operation"),
};

// NVMe reports reasons why selftest failed
const nvmeCriticalWarning: Record<string, string> = {
    spare: _("Spare capacity is below the threshold"),
    temperature: _("Temperature outside of recommended thresholds"),
    degraded: _("Degraded"),
    readonly: _("All media is in read-only mode"),
    volatile_mem: _("Volatile memory backup failed"),
    pmr_readonly: _("Persistent memory has become read-only")
};

function SmartActions({ smart_info }: any): TemplateResult {
    const smartSelftestStatus = smart_info.SmartSelftestStatus;

    const runSelfTest = (type: string) => {
        smart_info.SmartSelftestStart(type, {});
    };

    const abortSelfTest = () => {
        smart_info.SmartSelftestAbort({});
    };

    const testDisabled = smartSelftestStatus === "inprogress";

    const menuItems = html`
        ${StorageMenuItem({
            isDisabled: testDisabled,
            onClick: () => { runSelfTest('short'); },
            children: html`${_("Run short test")}`,
        })}
        ${StorageMenuItem({
            isDisabled: testDisabled,
            onClick: () => { runSelfTest('extended'); },
            children: html`${_("Run extended test")}`,
        })}
        ${StorageMenuItem({
            isDisabled: !testDisabled,
            onClick: () => { abortSelfTest(); },
            children: html`${_("Abort test")}`,
        })}
    `;

    return StorageBarMenu({ isKebab: true, label: _("Actions"), menuItems });
}

export const isSmartOK = (drive_type: string, smart_info: any) => {
    return (drive_type === "ata" && !smart_info.SmartFailing) ||
        (drive_type === "nvme" && smart_info.SmartCriticalWarning.length === 0);
};

export function SmartCard({ card, smart_info, drive_type }: any): TemplateResult {
    const powerOnHours = (drive_type === "ata")
        ? Math.floor(smart_info.SmartPowerOnSeconds / 3600)
        : smart_info.SmartPowerOnHours;

    const smartOK = isSmartOK(drive_type, smart_info);

    const status = selftestStatusDescription[smart_info.SmartSelftestStatus] +
        ((smart_info.SmartSelftestStatus === "inprogress" && smart_info.SmartSelftestPercentRemaining !== -1)
            ? `, ${100 - smart_info.SmartSelftestPercentRemaining}%`
            : "");

    const assessment = html`
        <div class="pf-v6-l-flex pf-m-space-items-xs">
            ${!smartOK ? html`
                <span class="pf-v6-c-icon pf-m-danger">
                    <i class="fas fa-exclamation-circle" aria-hidden="true"></i>
                </span>
            ` : nothing}
            ${drive_type === "ata" && !smartOK
                ? html`<span class="cockpit-disk-failing">${_("Disk is failing")}</span>`
                : nothing}
            ${drive_type === "nvme" && !smartOK
                ? html`<span class="cockpit-disk-failing">
                    ${_("Disk is failing") + ": " + smart_info.SmartCriticalWarning.map((reason: string) => nvmeCriticalWarning[reason]).join(", ")}
                  </span>`
                : nothing}
            ${smartOK
                ? html`<span>${_("Disk is OK")}</span>`
                : nothing}
            ${smart_info.SmartTemperature > 0
                ? html`<span>(${format_temperature(smart_info.SmartTemperature)})</span>`
                : nothing}
        </div>
    `;

    return StorageCard({ card, actions: SmartActions({ smart_info }), children: html`
        <div class="pf-v6-c-card__body">
            <dl class="pf-v6-c-description-list pf-m-horizontal"
                style="--pf-v6-c-description-list--m-horizontal__term--width: 20ch">
                ${StorageDescription({ title: _("Assessment"), children: assessment })}
                ${StorageDescription({ title: _("Power on hours"),
                    value: cockpit.format(_("$0 hours"), powerOnHours)
                })}
                ${StorageDescription({ title: _("Self-test status"), value: status })}
                ${drive_type === "ata" && smart_info.SmartNumBadSectors > 0
                    ? StorageDescription({ title: _("Number of bad sectors"), children: html`
                        <div class="pf-v6-l-flex pf-m-nowrap pf-m-space-items-xs">
                            <span class="pf-v6-c-icon pf-m-warning">
                                <i class="fas fa-exclamation-triangle" aria-hidden="true"></i>
                            </span>
                            ${smart_info.SmartNumBadSectors}
                        </div>
                    ` })
                    : nothing}
                ${drive_type === "ata" && smart_info.SmartNumAttributesFailing > 0
                    ? StorageDescription({ title: _("Attributes failing"), children: html`
                        <div class="pf-v6-l-flex pf-m-nowrap pf-m-space-items-xs">
                            <span class="pf-v6-c-icon pf-m-warning">
                                <i class="fas fa-exclamation-triangle" aria-hidden="true"></i>
                            </span>
                            ${smart_info.SmartNumAttributesFailing}
                        </div>
                    ` })
                    : nothing}
            </dl>
        </div>
    ` });
}
