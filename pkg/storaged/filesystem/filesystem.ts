/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, nothing, type TemplateResult } from 'lit';
import client from "../client";

import {
    block_name, fmt_size, validate_fsys_label
} from "../utils.js";
import {
    dialog_open, TextInput,
} from "../dialog.js";
import { StorageLink, StorageUsageBar, StorageSize } from "../storage-controls.js";
import { StorageCard, StorageDescription, new_card, useIsNarrow } from "../pages.js";

import { std_format_action } from "../block/actions.js";
import { is_mounted, MountPoint, mount_point_text, edit_mount_point } from "./utils.js";
import { mounting_dialog } from "./mounting-dialog.js";
import { check_mismounted_fsys, MismountAlert } from "./mismounting.js";

const _ = cockpit.gettext;

function MountPointUsageBar({ mount_point, block, short }: { mount_point: string, block: any, short?: boolean }): TemplateResult | string {
    const narrow = useIsNarrow();

    const stats = client.fsys_sizes.data[mount_point];
    if (stats)
        return StorageUsageBar({ stats, critical: 0.95, block: block_name(block), short });
    else if (short && !narrow)
        return StorageSize({ size: block.Size });
    else
        return fmt_size(block.Size);
}

export function make_filesystem_card(next: any, backing_block: any, content_block: any, fstab_config: any) {
    const [, mount_point] = fstab_config;
    const mismount_warning = check_mismounted_fsys(backing_block, content_block, fstab_config);
    const mounted = content_block && is_mounted(client, content_block);

    const mp_text = mount_point_text(mount_point, mounted);
    if (mp_text == null)
        return null;

    return new_card({
        title: content_block ? cockpit.format(_("$0 filesystem"), content_block.IdType) : _("Filesystem"),
        location: mp_text,
        next,
        page_size: MountPointUsageBar({ mount_point, block: backing_block, short: true }),
        has_warning: !!mismount_warning,
        component: FilesystemCard,
        props: { backing_block, content_block, fstab_config, mismount_warning },
        actions: [
            client.in_anaconda_mode() &&
                { title: _("Edit mount point"), action: () => edit_mount_point(content_block || backing_block) },
            content_block && mounted
                ? { title: _("Unmount"), action: () => mounting_dialog(client, content_block, "unmount") }
                : { title: _("Mount"), action: () => mounting_dialog(client, content_block || backing_block, "mount") },
            std_format_action(backing_block, content_block),
        ]
    });
}

export function FilesystemCard({
    card, backing_block, content_block, fstab_config, mismount_warning
}: any): TemplateResult {
    function rename_dialog() {
        // assert(content_block)
        const block_fsys = client.blocks_fsys[content_block.path];

        dialog_open({
            Title: _("Filesystem name"),
            Fields: [
                TextInput("name", _("Name"),
                          {
                              validate: (name: string) => validate_fsys_label(name, content_block.IdType),
                              value: content_block.IdLabel
                          })
            ],
            Action: {
                Title: _("Save"),
                action: function (vals: any) {
                    return block_fsys.SetLabel(vals.name, {});
                }
            }
        });
    }

    const [, mount_point] = fstab_config;
    const mounted = content_block && is_mounted(client, content_block);

    return StorageCard({ card, children: html`
        <div class="pf-v6-c-card__body">
            <dl class="pf-v6-c-description-list pf-m-horizontal-on-sm">
                ${StorageDescription({ title: _("Name"),
                    value: content_block?.IdLabel || "-",
                    action: StorageLink({ onClick: rename_dialog,
                        excuse: !content_block ? _("Filesystem is locked") : null,
                        children: _("edit"),
                    }),
                })}
                ${StorageDescription({ title: _("Mount point"),
                    children: MountPoint({ fstab_config, backing_block, content_block }),
                })}
                ${mounted
                    ? StorageDescription({ title: _("Usage"),
                        children: MountPointUsageBar({ mount_point, block: backing_block }),
                    })
                    : nothing}
            </dl>
        </div>
        ${mismount_warning ? html`
            <div class="pf-v6-c-card__body">
                ${MismountAlert({ warning: mismount_warning, fstab_config, backing_block, content_block })}
            </div>
        ` : nothing}
    ` });
}
