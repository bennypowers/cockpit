/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, nothing, type TemplateResult } from 'lit';
import client from "../client";

import * as python from "python.js";
import * as timeformat from "timeformat";

import { dialog_open, TextInput, PassInput } from "../dialog.js";
import { block_name, encode_filename, decode_filename, parse_options, unparse_options, extract_option, edit_crypto_config } from "../utils.js";
import { StorageCard, StorageDescription, new_card } from "../pages.js";
import luksmeta_monitor_hack_py from "./luksmeta-monitor-hack.py";
import { is_mounted } from "../filesystem/utils.js";
import { StorageLink } from "../storage-controls.js";
import { CryptoKeyslots } from "./keyslots.js";

const _ = cockpit.gettext;

export function make_encryption_card(next: any, block: any) {
    return new_card({
        title: _("Encryption"),
        next,
        type_extra: _("encrypted"),
        component: EncryptionCard,
        props: { block },
    });
}

interface LuksInfo {
    luks_version: string | null;
    slots: any[] | null;
    slot_error: any;
    max_slots: number | null;
    stop: () => void;
}

const luks_monitors: Record<string, LuksInfo> = {};

function get_luks_info(block: any): LuksInfo {
    const dev = decode_filename(block.Device);
    if (luks_monitors[dev])
        return luks_monitors[dev];

    const info: LuksInfo = {
        luks_version: null,
        slots: null,
        slot_error: null,
        max_slots: null,
        stop() { channel.close(); delete luks_monitors[dev]; },
    };

    const channel = python.spawn(luksmeta_monitor_hack_py, [dev], { superuser: "require" });
    let buf = "";

    channel.stream((output: string) => {
        buf += output;
        const lines = buf.split("\n");
        buf = lines[lines.length - 1];
        if (lines.length >= 2) {
            const data = JSON.parse(lines[lines.length - 2]);
            info.slots = data.slots;
            info.luks_version = data.version;
            info.max_slots = data.max_slots;
            client.dispatchEvent("changed");
        }
    });

    channel.catch((err: any) => {
        info.slots = [];
        info.slot_error = err;
        client.dispatchEvent("changed");
    });

    luks_monitors[dev] = info;
    return info;
}

function parse_tag_mtime(tag: string) {
    if (tag && tag.indexOf("1:") == 0) {
        try {
            const parts = tag.split("-")[1].split(".");
            // s:ns -> ms
            const mtime = parseInt(parts[0]) * 1000 + parseInt(parts[1]) * 1e-6;
            return cockpit.format(_("Last modified: $0"), timeformat.dateTime(mtime));
        } catch {
            return null;
        }
    } else
        return null;
}

interface MtimeInfo {
    mtime: string | null;
    stop: () => void;
}

const mtime_monitors: Record<string, MtimeInfo> = {};

function get_mtime_info(path: string | null): MtimeInfo {
    if (!path)
        return { mtime: null, stop() {} };
    if (mtime_monitors[path])
        return mtime_monitors[path];

    const info: MtimeInfo = {
        mtime: null,
        stop() { if (file) file.close(); delete mtime_monitors[path]; },
    };

    const file = cockpit.file(path, { superuser: "require" });
    file.watch((_content: any, tag: string) => { info.mtime = parse_tag_mtime(tag); client.dispatchEvent("changed"); },
               { read: false });

    mtime_monitors[path] = info;
    return info;
}

function EncryptionCard({ card, block }: { card: any, block: any }): TemplateResult {
    const luks_info = get_luks_info(block);

    let old_options: string | undefined;
    let passphrase_path: string | undefined;
    const old_config = block.Configuration.find((c: any) => c[0] == "crypttab");
    if (old_config) {
        old_options = (decode_filename(old_config[1].options.v)
                .split(",")
                .filter(function (s: string) { return s.indexOf("x-parent") !== 0 })
                .join(","));
        passphrase_path = decode_filename(old_config[1]["passphrase-path"].v);
    }

    const stored_passphrase_info = get_mtime_info(passphrase_path || null);

    const split_options = parse_options(old_options);
    let opt_noauto = extract_option(split_options, "noauto");
    const extra_options = unparse_options(split_options);

    function edit_stored_passphrase() {
        edit_crypto_config(block, function (config: any, commit: () => Promise<void>) {
            dialog_open({
                Title: _("Stored passphrase"),
                Fields: [
                    PassInput("passphrase", _("Stored passphrase"),
                              {
                                  value: (config && config['passphrase-contents']
                                      ? decode_filename(config['passphrase-contents'].v)
                                      : "")
                              })
                ],
                Action: {
                    Title: _("Save"),
                    action: function (vals: any) {
                        config["passphrase-contents"] = {
                            t: 'ay',
                            v: encode_filename(vals.passphrase)
                        };
                        delete config["passphrase-path"];
                        return commit();
                    }
                }
            });
        });
    }

    function edit_options() {
        const fsys_config = client.blocks_crypto[block.path]?.ChildConfiguration.find((c: any) => c[0] == "fstab");
        const content_block = client.blocks_cleartext[block.path];
        const is_fsys = fsys_config || (content_block && content_block.IdUsage == "filesystem");

        edit_crypto_config(block, function (config: any, commit: () => Promise<void>) {
            dialog_open({
                Title: _("Encryption options"),
                Fields: [
                    TextInput("options", "", { value: extra_options }),
                ],
                isFormHorizontal: false,
                Action: {
                    Title: _("Save"),
                    action: function (vals: any) {
                        let opts: string[] = [];
                        if (is_fsys && content_block)
                            opt_noauto = !is_mounted(client, content_block);
                        if (opt_noauto)
                            opts.push("noauto");
                        opts = opts.concat(parse_options(vals.options));
                        config.options = {
                            t: 'ay',
                            v: encode_filename(unparse_options(opts))
                        };
                        return commit();
                    }
                }
            });
        });
    }

    const cleartext = client.blocks_cleartext[block.path];

    const option_parts: string[] = [];
    if (extra_options)
        option_parts.push(extra_options);
    const options = option_parts.join(", ");

    return StorageCard({ card, children: html`
        <div class="pf-v6-c-card__body">
            <dl class="pf-v6-c-description-list pf-m-horizontal-on-sm wide-label">
                ${StorageDescription({ title: _("Encryption type"),
                    children: luks_info.luks_version ? "LUKS" + luks_info.luks_version : "-",
                })}
                ${StorageDescription({ title: _("Cleartext device"),
                    children: cleartext ? block_name(cleartext) : "-",
                })}
                ${StorageDescription({ title: _("Stored passphrase"),
                    value: passphrase_path ? stored_passphrase_info.mtime || _("yes") : _("none"),
                    action: StorageLink({ onClick: edit_stored_passphrase, children: _("edit") }),
                })}
                ${StorageDescription({ title: _("Options"),
                    value: options || _("none"),
                    action: StorageLink({ onClick: edit_options, children: _("edit") }),
                })}
            </dl>
        </div>
        ${CryptoKeyslots({ client, block,
            slots: luks_info.slots, slot_error: luks_info.slot_error,
            max_slots: luks_info.max_slots })}
    ` });
}
