/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import client from "../client";

import { block_short_name, get_active_usage, teardown_active_usage, fmt_size, decode_filename, reload_systemd } from "../utils.js";
import {
    dialog_open, SizeSlider, BlockingMessage, TeardownMessage, init_teardown_usage
} from "../dialog.js";
import { StorageButton, StorageOnOff } from "../storage-controls.js";

import { StorageCard, StorageDescription, new_page, new_card } from "../pages.js";
import { make_block_page } from "../block/create-pages.js";

import inotify_py from "inotify.py";
import vdo_monitor_py from "./vdo-monitor.py";

const _ = cockpit.gettext;

export function make_legacy_vdo_page(parent: any, vdo: any, backing_block: any, next_card: any) {
    const block = client.slashdevs_block[vdo.dev];

    function stop() {
        const usage = get_active_usage(client, block ? block.path : "/", _("stop"));

        if (usage.Blocking) {
            dialog_open({
                Title: cockpit.format(_("$0 is in use"), vdo.name),
                Body: BlockingMessage(usage),
            });
            return;
        }

        if (usage.Teardown) {
            dialog_open({
                Title: cockpit.format(_("Confirm stopping of $0"),
                                      vdo.name),
                Teardown: TeardownMessage(usage),
                Action: {
                    Title: _("Stop"),
                    action: function () {
                        return teardown_active_usage(client, usage)
                                .then(function () {
                                    return vdo.stop();
                                });
                    }
                },
                Inits: [
                    init_teardown_usage(client, usage)
                ]
            });
        } else {
            return vdo.stop();
        }
    }

    function delete_() {
        const usage = get_active_usage(client, block ? block.path : "/", _("delete"));

        if (usage.Blocking) {
            dialog_open({
                Title: cockpit.format(_("$0 is in use"), vdo.name),
                Body: BlockingMessage(usage),
            });
            return;
        }

        function wipe_with_teardown(block: any) {
            return block.Format("empty", { 'tear-down': { t: 'b', v: true } }).then(reload_systemd);
        }

        function teardown_configs() {
            if (block) {
                return wipe_with_teardown(block);
            } else {
                return vdo.start()
                        .then(function () {
                            return client.wait_for(() => client.slashdevs_block[vdo.dev])
                                    .then(function (block: any) {
                                        return wipe_with_teardown(block)
                                                .catch((error: any) => {
                                                    // systemd might have mounted it, let's try unmounting
                                                    const block_fsys = client.blocks_fsys[block.path];
                                                    if (block_fsys) {
                                                        return block_fsys.Unmount({})
                                                                .then(() => wipe_with_teardown(block));
                                                    } else {
                                                        return Promise.reject(error);
                                                    }
                                                });
                                    });
                        });
            }
        }

        dialog_open({
            Title: cockpit.format(_("Permanently delete $0?"), vdo.name),
            Body: TeardownMessage(usage),
            Action: {
                Title: _("Delete"),
                Danger: _("Deleting erases all data on a VDO device."),
                action: function () {
                    return (teardown_active_usage(client, usage)
                            .then(teardown_configs)
                            .then(function () {
                                return vdo.remove();
                            }));
                }
            },
            Inits: [
                init_teardown_usage(client, usage)
            ]
        });
    }

    const vdo_card = new_card({
        title: cockpit.format(_("VDO device $0"), vdo.name),
        next: next_card,
        page_location: ["vdo", vdo.name],
        page_name: block_short_name(backing_block),
        page_size: vdo.logical_size,
        job_path: backing_block.path,
        component: VDODetails,
        props: { vdo },
        actions: [
            (block
                ? { title: _("Stop"), action: stop }
                : { title: _("Start"), action: () => vdo.start() }
            ),
            { title: _("Delete"), action: delete_, danger: true }
        ],
    });

    if (block) {
        make_block_page(parent, block, vdo_card);
    } else {
        new_page(parent, vdo_card);
    }
}

@customElement('cockpit-vdo-details')
class VDODetails extends LitElement {
    @state() private _stats: any = null;
    private _poll_path: string | null = null;
    private _poll_process: any = null;

    // Render into light DOM like all storaged components
    createRenderRoot() { return this; }

    card: any;
    vdo: any;

    connectedCallback() {
        super.connectedCallback();
        // Props are set on the element by the pages framework
        this._ensurePolling(true);
    }

    updated() {
        this._ensurePolling(true);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this._ensurePolling(false);
    }

    private _ensurePolling(enable: boolean) {
        const vdo = this.vdo;
        if (!vdo) return;
        const block = client.slashdevs_block[vdo.dev];
        const path = enable && block ? vdo.dev : null;

        let buf = "";

        if (this._poll_path === path)
            return;

        if (this._poll_path) {
            this._poll_process.close();
            this._stats = null;
        }

        if (path)
            this._poll_process = cockpit.spawn(
                [client.legacy_vdo_overlay.python, "--", "-", path],
                { superuser: "require" }
            )
                    .input(inotify_py + vdo_monitor_py)
                    .stream((data: string) => {
                        buf += data;
                        const lines = buf.split("\n");
                        buf = lines[lines.length - 1];
                        if (lines.length >= 2) {
                            this._stats = JSON.parse(lines[lines.length - 2]);
                        }
                    });
        this._poll_path = path;
    }

    render() {
        const card = this.card;
        const vdo = this.vdo;
        if (!vdo) return nothing;

        const block = client.slashdevs_block[vdo.dev];
        const backing_block = client.slashdevs_block[vdo.backing_dev];

        function force_delete() {
            return vdo.force_remove();
        }

        if (vdo.broken) {
            return html`
                <div class="pf-v6-c-card pf-m-plain">
                    <pf-v6-alert variant="danger" inline>
                        <span slot="title">${_("The creation of this VDO device did not finish and the device can't be used.")}</span>
                        <div slot="action">
                            ${StorageButton({ onClick: force_delete, children: _("Remove device") })}
                        </div>
                    </pf-v6-alert>
                </div>
            `;
        }

        const alerts: TemplateResult[] = [];
        if (backing_block && backing_block.Size > vdo.physical_size)
            alerts.push(html`
                <pf-v6-alert variant="warning" inline>
                    <span slot="title">${_("This VDO device does not use all of its backing device.")}</span>
                    ${cockpit.format(_("Only $0 of $1 are used."),
                                     fmt_size(vdo.physical_size),
                                     fmt_size(backing_block.Size))}
                    <div slot="action">
                        ${StorageButton({ onClick: vdo.grow_physical, children: _("Grow to take all space") })}
                    </div>
                </pf-v6-alert>
            `);

        function grow_logical() {
            dialog_open({
                Title: cockpit.format(_("Grow logical size of $0"), vdo.name),
                Fields: [
                    SizeSlider("lsize", _("Logical size"),
                               {
                                   max: 5 * vdo.logical_size,
                                   min: vdo.logical_size,
                                   round: 512,
                                   value: vdo.logical_size,
                                   allow_infinite: true
                               })
                ],
                Action: {
                    Title: _("Grow"),
                    action: function (vals: any) {
                        if (vals.lsize > vdo.logical_size)
                            return vdo.grow_logical(vals.lsize).then(() => {
                                if (block && block.IdUsage == "filesystem")
                                    return cockpit.spawn(["fsadm", "resize",
                                        decode_filename(block.Device)],
                                                         { superuser: "require", err: "message" });
                            });
                    }
                }
            });
        }

        function fmt_perc(num: number | undefined) {
            if (num || num == 0)
                return num + "%";
            else
                return "--";
        }

        const stats = this._stats;

        return StorageCard({ card, alerts, children: html`
            <div class="pf-v6-c-card__body">
                <dl class="pf-v6-c-description-list pf-m-horizontal-on-sm">
                    ${StorageDescription({ title: _("Device file"), value: vdo.dev })}
                    ${StorageDescription({ title: _("Physical"),
                        children: stats
                            ? html`${cockpit.format(_("$0 data + $1 overhead used of $2 ($3)"),
                                                     fmt_size(stats.dataBlocksUsed * stats.blockSize),
                                                     fmt_size(stats.overheadBlocksUsed * stats.blockSize),
                                                     fmt_size(vdo.physical_size),
                                                     fmt_perc(stats.usedPercent))}`
                            : html`${fmt_size(vdo.physical_size)}`,
                    })}
                    ${StorageDescription({ title: _("Logical"),
                        children: html`
                            ${stats
                                ? cockpit.format(_("$0 used of $1 ($2 saved)"),
                                                  fmt_size(stats.logicalBlocksUsed * stats.blockSize),
                                                  fmt_size(vdo.logical_size),
                                                  fmt_perc(stats.savingPercent))
                                : fmt_size(vdo.logical_size)}
                            \u00a0 ${StorageButton({ onClick: grow_logical, children: _("Grow") })}
                        `,
                    })}
                    ${StorageDescription({ title: _("Index memory"),
                        value: fmt_size(vdo.index_mem * 1024 * 1024 * 1024),
                    })}
                    ${StorageDescription({ title: _("Compression"),
                        children: StorageOnOff({
                            state: vdo.compression,
                            "aria-label": _("Use compression"),
                            onChange: () => vdo.set_compression(!vdo.compression),
                        }),
                    })}
                    ${StorageDescription({ title: _("Deduplication"),
                        children: StorageOnOff({
                            state: vdo.deduplication,
                            "aria-label": _("Use deduplication"),
                            onChange: () => vdo.set_deduplication(!vdo.deduplication),
                        }),
                    })}
                </dl>
            </div>
        ` });
    }
}
