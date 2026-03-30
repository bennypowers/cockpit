/*
 * Copyright (C) 2018 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, nothing, type TemplateResult } from 'lit';
import client from "../client.js";

import { fmt_to_html } from "utils.js";
import kernelopt_sh from "kernelopt.sh";

import { remember_passphrase } from "../anaconda.js";

import {
    dialog_open,
    SelectOneRadio, TextInput, PassInput, Skip
} from "../dialog.js";
import {
    decode_filename, encode_filename, get_block_mntopts, block_name, for_each_async,
    parse_options, extract_option, unparse_options, edit_crypto_config,
    contains_rootfs,
} from "../utils.js";
import { StorageButton } from "../storage-controls.js";

import clevis_luks_passphrase_sh from "./clevis-luks-passphrase.sh";
import { validate_url, get_tang_adv, TangKeyVerification } from "./tang.js";
import { getPackageManager, InstallProgressType } from "packagemanager.js";

const _ = cockpit.gettext;

/* Clevis operations
 */

function clevis_add(block: any, pin: string, cfg: any, passphrase: string) {
    const dev = decode_filename(block.Device);
    return cockpit.spawn(["clevis", "luks", "bind", "-f", "-k", "-", "-d", dev, pin, JSON.stringify(cfg)],
                         { superuser: "require", err: "message" }).input(passphrase);
}

function clevis_remove(block: any, key: any) {
    // clevis-luks-unbind needs a tty on stdin for some reason.
    return cockpit.spawn(["clevis", "luks", "unbind", "-d", decode_filename(block.Device), "-s", key.slot, "-f"],
                         { superuser: "require", pty: true, err: "message" });
}

export function clevis_recover_passphrase(block: any, just_type: boolean) {
    const dev = decode_filename(block.Device);
    const args: string[] = [];
    if (just_type)
        args.push("--type");
    args.push(dev);
    return cockpit.script(clevis_luks_passphrase_sh, args,
                          { superuser: "require", err: "message" })
            .then((output: string) => output.trim());
}

async function clevis_unlock(client: any, block: any, luksname: string | null, readonly: boolean) {
    const dev = decode_filename(block.Device);
    const clear_dev = luksname || "luks-" + block.IdUUID;

    if (readonly) {
        // HACK - clevis-luks-unlock can not unlock things readonly.
        // But see https://github.com/latchset/clevis/pull/317 (merged
        // Feb 2023, unreleased as of Feb 2024).
        const passphrase = await clevis_recover_passphrase(block, false);
        const crypto = client.blocks_crypto[block.path];
        const unlock_options = { "read-only": { t: "b", v: readonly } };
        await crypto.Unlock(passphrase, unlock_options);
        return;
    }

    await cockpit.spawn(["clevis", "luks", "unlock", "-d", dev, "-n", clear_dev],
                        { superuser: "require" });
}

export async function unlock_with_type(client: any, block: any, passphrase: string | null, passphrase_type: string | null, override_readonly?: boolean | null) {
    const crypto = client.blocks_crypto[block.path];
    let readonly: any = false;
    let luksname: string | null = null;

    for (const c of block.Configuration) {
        if (c[0] == "crypttab") {
            const options = parse_options(decode_filename(c[1].options.v));
            readonly = extract_option(options, "readonly") || extract_option(options, "read-only");
            luksname = decode_filename(c[1].name.v);
            break;
        }
    }

    if (override_readonly !== null && override_readonly !== undefined)
        readonly = override_readonly;

    const unlock_options = { "read-only": { t: "b", v: readonly } };

    if (passphrase) {
        await crypto.Unlock(passphrase, unlock_options);
        remember_passphrase(block, passphrase);
    } else if (passphrase_type == "stored") {
        await crypto.Unlock("", unlock_options);
    } else if (passphrase_type == "clevis") {
        await clevis_unlock(client, block, luksname, readonly);
    } else {
        // This should always be caught and should never show up in the UI
        throw new Error("No passphrase");
    }
}

/* Passphrase operations
 */

function passphrase_add(block: any, new_passphrase: string, old_passphrase: string) {
    const dev = decode_filename(block.Device);
    return cockpit.spawn(["cryptsetup", "luksAddKey", dev],
                         { superuser: "require", err: "message" }).input(old_passphrase + "\n" + new_passphrase);
}

function passphrase_change(block: any, key: any, new_passphrase: string, old_passphrase: string) {
    const dev = decode_filename(block.Device);
    return cockpit.spawn(["cryptsetup", "luksChangeKey", dev, "--key-slot", key.slot.toString()],
                         { superuser: "require", err: "message" }).input(old_passphrase + "\n" + new_passphrase + "\n");
}

function slot_remove(block: any, slot: number, passphrase: string | false) {
    const dev = decode_filename(block.Device);
    const opts: any = { superuser: "require", err: "message" };
    const cmd = ["cryptsetup", "luksKillSlot", dev, slot.toString()];
    if (passphrase === false) {
        cmd.splice(2, 0, "-q");
        opts.pty = true;
    }

    const spawn = cockpit.spawn(cmd, opts);
    if (passphrase !== false)
        spawn.input(passphrase + "\n");

    return spawn;
}

function passphrase_test(block: any, passphrase: string) {
    const dev = decode_filename(block.Device);
    return (cockpit.spawn(["cryptsetup", "luksOpen", "--test-passphrase", dev],
                          { superuser: "require", err: "message" }).input(passphrase)
            .then(() => true)
            .catch(() => false));
}

/* Dialogs
 */

export function existing_passphrase_fields(explanation: string) {
    return [
        Skip("medskip", { visible: (vals: any) => vals.needs_explicit_passphrase }),
        PassInput("passphrase", _("Disk passphrase"),
                  {
                      visible: (vals: any) => vals.needs_explicit_passphrase,
                      validate: (val: string) => !val.length && _("Passphrase cannot be empty"),
                      explanation
                  })
    ];
}

function get_stored_passphrase(block: any, just_type: boolean) {
    const pub_config = block.Configuration.find((c: any) => c[0] == "crypttab");
    if (pub_config && pub_config[1]["passphrase-path"] && decode_filename(pub_config[1]["passphrase-path"].v) != "") {
        if (just_type)
            return Promise.resolve("stored");
        return block.GetSecretConfiguration({}).then(function (items: any) {
            for (let i = 0; i < items.length; i++) {
                if (items[i][0] == 'crypttab' && items[i][1]['passphrase-contents'])
                    return decode_filename(items[i][1]['passphrase-contents'].v);
            }
            return "";
        });
    }
}

export function get_existing_passphrase(block: any, just_type: boolean) {
    return clevis_recover_passphrase(block, just_type).then((passphrase: string) => {
        return passphrase || get_stored_passphrase(block, just_type);
    });
}

export function request_passphrase_on_error_handler(dlg: any, vals: any, recovered_passphrase: string, block: any) {
    return function (error: any) {
        if (vals.passphrase === undefined && block) {
            return (passphrase_test(block, recovered_passphrase)
                    .then(good => {
                        if (!good)
                            dlg.set_values({ needs_explicit_passphrase: true });
                        return Promise.reject(error);
                    }));
        } else
            return Promise.reject(error);
    };
}

export function init_existing_passphrase(block: any, just_type: boolean, callback?: (passphrase: string) => void) {
    return {
        title: _("Unlocking disk"),
        func: (dlg: any) => {
            const backing = client.blocks[block.CryptoBackingDevice];
            return get_existing_passphrase(backing || block, just_type).then((passphrase: string) => {
                if (!passphrase)
                    dlg.set_values({ needs_explicit_passphrase: true });
                if (callback)
                    callback(passphrase);
                return passphrase;
            });
        }
    };
}

/* Getting the system ready for NBDE on the root filesystem.

   We need the clevis module in the initrd.  If it is not there, the
   clevis-dracut package should be installed and the initrd needs to
   be regenerated.  We do this only after the user has agreed to it.

   The kernel command line needs to have rd.neednet=1 in it.  We just
   do this unconditionally because it's so fast.
*/

function ensure_package_installed(steps: any[], progress: (text: string | null, cancel: (() => void) | null) => void, package_name: string) {
    function status_callback(progress: (text: string | null, cancel: (() => void) | null) => void) {
        return (p: any) => {
            let text: string | null = null;
            if (p.waiting) {
                text = _("Waiting for other software management operations to finish");
            } else if (p.package) {
                let fmt;
                if (p.info == InstallProgressType.DOWNLOADING)
                    fmt = _("Downloading $0");
                else if (p.info == InstallProgressType.REMOVING)
                    fmt = _("Removing $0");
                else
                    fmt = _("Installing $0");
                text = cockpit.format(fmt, p.package);
            }
            progress(text, p.cancel);
        };
    }

    progress(cockpit.format(_("Checking for $0 package"), package_name), null);
    return getPackageManager().then(pk => {
        return pk.check_missing_packages([package_name]).then((data: any) => {
            progress(null, null);
            if (data.missing_names.length + data.unavailable_names.length > 0)
                steps.push({
                    title: cockpit.format(_("The $0 package must be installed."), package_name),
                    func: (progress: any) => {
                        if (data.remove_names.length > 0)
                            return Promise.reject(cockpit.format(_("Installing $0 would remove $1."), package_name, data.remove_names[0]));
                        else if (data.unavailable_names.length > 0)
                            return Promise.reject(cockpit.format(_("The $0 package is not available from any repository."), package_name));
                        else
                            return pk.install_missing_packages(data, status_callback(progress));
                    }
                });
        });
    })
            .catch((error: any) => {
            // Something wrong with PackageKit or dnf5daemon, maybe it is not even
            // installed.  Let's show the error during fixing.
                progress(null, null);
                steps.push({
                    title: cockpit.format(_("The $0 package must be installed."), package_name),
                    func: (_progress: any) => {
                        if (error.problem == "not-found") {
                            return Promise.reject(cockpit.format(_("Error installing $0: PackageKit or dnf5daemon-server is not installed"), package_name));
                        } else {
                            return Promise.reject(cockpit.format(_("Unexpected PackageManager error during installation of $0: $1"), package_name, error.toString())); // not-covered: OS error
                        }
                    }
                });
            });
}

function ensure_initrd_clevis_support(steps: any[], progress: (text: string | null, cancel: (() => void) | null) => void, package_name: string) {
    const task = cockpit.spawn(["lsinitrd", "-m"], { superuser: "require", err: "message" });
    progress(_("Checking for NBDE support in the initrd"), () => task.close());
    return task.then((data: string) => {
        progress(null, null);
        if (data.indexOf("clevis") < 0) {
            return ensure_package_installed(steps, progress, package_name)
                    .then(() => {
                        steps.push({
                            title: _("The initrd must be regenerated."),
                            func: (progress: any) => {
                                // dracut doesn't react to SIGINT, so let's not enable our Cancel button
                                progress(_("Regenerating initrd"), null);
                                return cockpit.spawn(["dracut", "--force", "--regenerate-all"],
                                                     { superuser: "require", err: "message" });
                            }
                        });
                    });
        }
    });
}

function ensure_root_nbde_support(steps: any[], progress: (text: string | null, cancel: (() => void) | null) => void) {
    progress(_("Adding rd.neednet=1 to kernel command line"), null);
    return cockpit.script(kernelopt_sh, ["set", "rd.neednet=1"],
                          { superuser: "require", err: "message" })
            .then(() => ensure_initrd_clevis_support(steps, progress, "clevis-dracut"));
}

function ensure_fstab_option(steps: any[], progress: (text: string | null, cancel: (() => void) | null) => void, client: any, block: any, option: string) {
    const cleartext = client.blocks_cleartext[block.path];
    const crypto = client.blocks_crypto[block.path];
    const fsys_config = cleartext
        ? cleartext.Configuration.find((c: any) => c[0] == "fstab")
        : crypto?.ChildConfiguration.find((c: any) => c[0] == "fstab");
    const fsys_options = fsys_config && parse_options(get_block_mntopts(fsys_config[1]));

    if (!fsys_options || fsys_options.indexOf(option) >= 0)
        return Promise.resolve();

    const new_fsys_options = fsys_options.concat([option]);
    const new_fsys_config = [
        "fstab",
        Object.assign({ }, fsys_config[1],
                      {
                          opts: {
                              t: 'ay',
                              v: encode_filename(unparse_options(new_fsys_options))
                          }
                      })
    ];
    progress(cockpit.format(_("Adding \"$0\" to filesystem options"), option), null);
    return block.UpdateConfigurationItem(fsys_config, new_fsys_config, { });
}

function ensure_crypto_option(steps: any[], progress: (text: string | null, cancel: (() => void) | null) => void, client: any, block: any, option: string) {
    const crypto_config = block.Configuration.find((c: any) => c[0] == "crypttab");
    const crypto_options = crypto_config && parse_options(decode_filename(crypto_config[1].options.v));
    if (!crypto_options || crypto_options.indexOf(option) >= 0)
        return Promise.resolve();

    const new_crypto_options = crypto_options.concat([option]);
    progress(cockpit.format(_("Adding \"$0\" to encryption options"), option), null);
    return edit_crypto_config(block, (config: any, commit: () => Promise<void>) => {
        config.options = { t: 'ay', v: encode_filename(unparse_options(new_crypto_options)) };
        return commit();
    });
}

function ensure_systemd_unit_enabled(steps: any[], progress: (text: string | null, cancel?: (() => void) | null) => void, name: string, package_name?: string) {
    progress(cockpit.format(_("Enabling $0"), name));
    return cockpit.spawn(["systemctl", "is-enabled", name], { err: "message" })
            .catch((err: any, output: string) => {
                if (err && (output == "" || output.trim() == "not-found") && package_name) {
                    // We assume that installing the package will enable the unit.
                    return ensure_package_installed(steps, progress, package_name);
                } else
                    return cockpit.spawn(["systemctl", "enable", name],
                                         { superuser: "require", err: "message" });
            });
}

function ensure_non_root_nbde_support(steps: any[], progress: (text: string | null, cancel: (() => void) | null) => void, client: any, block: any) {
    return ensure_systemd_unit_enabled(steps, progress, "remote-cryptsetup.target")
            .then(() => ensure_systemd_unit_enabled(steps, progress, "clevis-luks-askpass.path", "clevis-systemd"))
            .then(() => ensure_fstab_option(steps, progress, client, block, "_netdev"))
            .then(() => ensure_crypto_option(steps, progress, client, block, "_netdev"));
}

function ensure_nbde_support(steps: any[], progress: (text: string | null, cancel: (() => void) | null) => void, client: any, block: any) {
    if (contains_rootfs(client, block.path)) {
        if (client.get_config("nbde_root_help", false)) {
            (steps as any).is_root = true;
            return ensure_root_nbde_support(steps, progress);
        } else
            return Promise.resolve();
    } else
        return ensure_non_root_nbde_support(steps, progress, client, block);
}

function ensure_nbde_support_dialog(steps: any[], client: any, block: any, url: string, adv: any, old_key: any, existing_passphrase: string) {
    const dlg = dialog_open({
        Title: _("Add Network Bound Disk Encryption"),
        Body: html`
            <p>
                ${(steps as any).is_root
                    ? _("The system does not currently support unlocking the root filesystem with a Tang keyserver.")
                    : _("The system does not currently support unlocking a filesystem with a Tang keyserver during boot.")}
            </p>
            <p>
                ${_("These additional steps are necessary:")}
            </p>
            <ul>
                ${steps.map((s: any) => html`<li>${s.title}</li>`)}
            </ul>`,
        Fields: existing_passphrase_fields(_("Saving a new passphrase requires unlocking the disk. Please provide a current disk passphrase.")),
        Action: {
            Title: _("Fix NBDE support"),
            action: (vals: any, progress: any) => {
                return for_each_async(steps, (s: any) => s.func(progress))
                        .then(() => {
                            steps = [];
                            progress(_("Adding key"), null);
                            return add_or_update_tang(dlg, vals, block,
                                                      url, adv, old_key,
                                                      vals.passphrase || existing_passphrase);
                        });
            }
        }
    });
}

function add_dialog(client: any, block: any) {
    let recovered_passphrase: string;

    dialog_open({
        Title: _("Add key"),
        Fields: [
            SelectOneRadio("type", _("Key source"),
                           {
                               value: "luks-passphrase",
                               visible: (vals: any) => client.features.clevis,
                               widest_title: _("Repeat passphrase"),
                               choices: [
                                   { value: "luks-passphrase", title: _("Passphrase") },
                                   { value: "tang", title: _("Tang keyserver") }
                               ]
                           }),
            Skip("medskip"),
            PassInput("new_passphrase", _("New passphrase"),
                      {
                          visible: (vals: any) => !client.features.clevis || vals.type == "luks-passphrase",
                          validate: (val: string) => !val.length && _("Passphrase cannot be empty"),
                          new_password: true
                      }),
            PassInput("new_passphrase2", _("Repeat passphrase"),
                      {
                          visible: (vals: any) => !client.features.clevis || vals.type == "luks-passphrase",
                          validate: (val: string, vals: any) => {
                              return (vals.new_passphrase.length &&
                                                        vals.new_passphrase != val &&
                                                        _("Passphrases do not match"));
                          },
                          new_password: true
                      }),
            TextInput("tang_url", _("Keyserver address"),
                      {
                          visible: (vals: any) => client.features.clevis && vals.type == "tang",
                          validate: validate_url
                      })
        ].concat(existing_passphrase_fields(_("Saving a new passphrase requires unlocking the disk. Please provide a current disk passphrase."))),
        Action: {
            Title: _("Add"),
            action: function (vals: any, progress: any) {
                const existing_passphrase = vals.passphrase || recovered_passphrase;
                if (!client.features.clevis || vals.type == "luks-passphrase") {
                    return passphrase_add(block, vals.new_passphrase, existing_passphrase);
                } else {
                    return get_tang_adv(vals.tang_url)
                            .then(adv => {
                                edit_tang_adv(client, block, null,
                                              vals.tang_url, adv, existing_passphrase);
                            });
                }
            }
        },
        Inits: [
            init_existing_passphrase(block, false, pp => { recovered_passphrase = pp })
        ]
    });
}

function edit_passphrase_dialog(block: any, key: any) {
    dialog_open({
        Title: _("Change passphrase"),
        Fields: [
            PassInput("old_passphrase", _("Old passphrase"),
                      { validate: (val: string) => !val.length && _("Passphrase cannot be empty") }),
            Skip("medskip"),
            PassInput("new_passphrase", _("New passphrase"),
                      {
                          validate: (val: string) => !val.length && _("Passphrase cannot be empty"),
                          new_password: true
                      }),
            PassInput("new_passphrase2", _("Repeat passphrase"),
                      {
                          validate: (val: string, vals: any) => vals.new_passphrase.length && vals.new_passphrase != val && _("Passphrases do not match"),
                          new_password: true
                      })
        ],
        Action: {
            Title: _("Save"),
            action: (vals: any) => passphrase_change(block, key, vals.new_passphrase, vals.old_passphrase)
        }
    });
}

function edit_clevis_dialog(client: any, block: any, key: any) {
    let recovered_passphrase: string;

    dialog_open({
        Title: _("Edit Tang keyserver"),
        Fields: [
            TextInput("tang_url", _("Keyserver address"),
                      {
                          validate: validate_url,
                          value: key.url
                      })
        ].concat(existing_passphrase_fields(_("Saving a new passphrase requires unlocking the disk. Please provide a current disk passphrase."))),
        Action: {
            Title: _("Save"),
            action: function (vals: any) {
                const existing_passphrase = vals.passphrase || recovered_passphrase;
                return get_tang_adv(vals.tang_url).then(adv => {
                    edit_tang_adv(client, block, key, vals.tang_url, adv, existing_passphrase);
                });
            }
        },
        Inits: [
            init_existing_passphrase(block, false, pp => { recovered_passphrase = pp })
        ]
    });
}

function add_or_update_tang(dlg: any, vals: any, block: any, url: string, adv: any, old_key: any, passphrase: string) {
    return clevis_add(block, "tang", { url, adv }, vals.passphrase || passphrase).then(() => {
        if (old_key)
            return clevis_remove(block, old_key);
    })
            .catch(request_passphrase_on_error_handler(dlg, vals, passphrase, block));
}

async function edit_tang_adv(client: any, block: any, key: any, url: string, adv: any, passphrase: string) {
    const dlg = dialog_open({
        Title: _("Verify key"),
        Body: await TangKeyVerification({ url, adv }),
        Fields: existing_passphrase_fields(_("Saving a new passphrase requires unlocking the disk. Please provide a current disk passphrase.")),
        Action: {
            Title: _("Trust key"),
            action: function (vals: any, progress: any) {
                if (key) {
                    return add_or_update_tang(dlg, vals, block,
                                              url, adv, key,
                                              passphrase);
                } else {
                    const steps: any[] = [];
                    return ensure_nbde_support(steps, progress, client, block)
                            .then(() => {
                                if (steps.length > 0)
                                    ensure_nbde_support_dialog(steps, client, block, url,
                                                               adv, key, passphrase);
                                else {
                                    progress(null, null);
                                    return add_or_update_tang(dlg, vals, block,
                                                              url, adv, key,
                                                              passphrase);
                                }
                            });
                }
            }
        }
    });
}

const RemovePassphraseField = (tag: string, key: any, dev: string) => {
    function validate(val: any) {
        if (val === "")
            return _("Passphrase can not be empty");
    }

    return {
        tag,
        title: null,
        options: { validate },
        initial_value: "",
        bare: true,

        render: (val: any, change: (v: any) => void, validated: string, error: string) => {
            return html`
                <div class="pf-v6-l-stack pf-m-gutter">
                    <p>${fmt_to_html(_("Passphrase removal may prevent unlocking $0."), html`<b>${dev}</b>`)}</p>
                    <label>
                        <input type="checkbox"
                               id="force-remove-passphrase"
                               .checked=${val !== false}
                               @change=${(e: Event) => change((e.target as HTMLInputElement).checked ? "" : false)}>
                        ${_("Confirm removal with an alternate passphrase")}
                    </label>
                    ${val === false
                        ? html`<p class="slot-warning">
                            ${_("Removing a passphrase without confirmation of another passphrase may prevent unlocking or key management, if other passphrases are forgotten or lost.")}
                        </p>`
                        : html`<div class="pf-v6-c-form__group">
                            <label class="pf-v6-c-form__label" for="remove-passphrase">
                                <span class="pf-v6-c-form__label-text">${_("Passphrase from any other key slot")}</span>
                            </label>
                            <div class="pf-v6-c-form__group-control">
                                <input class="pf-v6-c-form-control" id="remove-passphrase" type="password"
                                       .value=${val}
                                       @input=${(e: Event) => change((e.target as HTMLInputElement).value)}>
                            </div>
                        </div>`
                    }
                </div>`;
        }
    };
};

function remove_passphrase_dialog(block: any, key: any) {
    dialog_open({
        Title: cockpit.format(_("Remove passphrase in key slot $0?"), key.slot),
        Fields: [
            RemovePassphraseField("passphrase", key, block_name(block))
        ],
        isFormHorizontal: false,
        Action: {
            DangerButton: true,
            Title: _("Remove"),
            action: function (vals: any) {
                return slot_remove(block, key.slot, vals.passphrase);
            }
        }
    });
}

const RemoveClevisField = (tag: string, key: any, dev: string) => {
    return {
        tag,
        title: null,
        options: { },
        initial_value: "",
        bare: true,

        render: (val: any, change: (v: any) => void) => {
            return html`
                <div data-field=${tag}>
                    <p>${fmt_to_html(_("Remove $0?"), html`<b>${key.url}</b>`)}</p>
                    <p class="slot-warning">${fmt_to_html(_("Keyserver removal may prevent unlocking $0."), html`<b>${dev}</b>`)}</p>
                </div>`;
        }
    };
};

function remove_clevis_dialog(client: any, block: any, key: any) {
    dialog_open({
        Title: _("Remove Tang keyserver?"),
        Fields: [
            RemoveClevisField("keyserver", key, block_name(block))
        ],
        Action: {
            DangerButton: true,
            Title: _("Remove"),
            action: function () {
                return clevis_remove(block, key);
            }
        }
    });
}

export function CryptoKeyslots({ client, block, slots, slot_error, max_slots }: {
    client: any;
    block: any;
    slots: any[] | null;
    slot_error: any;
    max_slots: number | null;
}): TemplateResult | typeof nothing {
    if ((slots == null && slot_error == null) || slot_error == "not-found")
        return nothing;

    function decode_clevis_slot(slot: any) {
        if (slot.ClevisConfig) {
            const clevis = JSON.parse(slot.ClevisConfig.v);
            if (clevis.pin && clevis.pin == "tang" && clevis.tang) {
                return {
                    slot: slot.Index.v,
                    type: "tang",
                    url: clevis.tang.url
                };
            } else {
                return {
                    slot: slot.Index.v,
                    type: "unknown",
                    pin: clevis.pin
                };
            }
        } else {
            return {
                slot: slot.Index.v,
                type: "luks-passphrase"
            };
        }
    }

    const keys = slots ? slots.map(decode_clevis_slot).filter(k => !!k) : [];

    let table: TemplateResult;
    if (keys.length == 0) {
        let text: string;
        if (slot_error) {
            if (slot_error.problem == "access-denied")
                text = _("The currently logged in user is not permitted to see information about keys.");
            else
                text = slot_error.toString();
        } else {
            text = _("No keys added");
        }
        table = html`
            <div class="pf-v6-c-empty-state">
                <div class="pf-v6-c-empty-state__body">
                    ${text}
                </div>
            </div>`;
    } else {
        const rows: TemplateResult[] = [];

        const add_row = (slot: number, type: string, desc: string, edit: (() => void) | null, edit_excuse: string | null, remove: () => void) => {
            rows.push(html`
                <pf-v6-tr data-row-slot=${slot}>
                    <pf-v6-td>${type}</pf-v6-td>
                    <pf-v6-td>${desc}</pf-v6-td>
                    <pf-v6-td>${cockpit.format(_("Slot $0"), slot)}</pf-v6-td>
                    <pf-v6-td class="pf-v6-u-text-nowrap pf-v6-c-table__action">
                        ${StorageButton({ onClick: edit || (() => {}),
                            ariaLabel: _("Edit"),
                            excuse: edit_excuse || ((keys.length == max_slots)
                                ? _("Editing a key requires a free slot")
                                : undefined),
                            children: html`<pf-v6-icon icon="pen-to-square" set="fas"></pf-v6-icon>` })}
                        ${StorageButton({ onClick: remove,
                            ariaLabel: _("Remove"),
                            excuse: keys.length == 1 ? _("The last key slot can not be removed") : undefined,
                            children: html`<pf-v6-icon icon="minus" set="fas"></pf-v6-icon>` })}
                    </pf-v6-td>
                </pf-v6-tr>`);
        };

        keys.sort((a, b) => a.slot - b.slot).forEach(key => {
            if (key.type == "luks-passphrase") {
                add_row(key.slot,
                        _("Passphrase"), "",
                        () => edit_passphrase_dialog(block, key), null,
                        () => remove_passphrase_dialog(block, key));
            } else if (key.type == "tang") {
                add_row(key.slot,
                        _("Keyserver"), key.url,
                        () => edit_clevis_dialog(client, block, key), null,
                        () => remove_clevis_dialog(client, block, key));
            } else {
                add_row(key.slot,
                        _("Unknown type"), "",
                        null, _("Key slots with unknown types can not be edited here"),
                        () => remove_clevis_dialog(client, block, key));
            }
        });

        table = html`
            <pf-v6-table id="encryption-keys" aria-label=${_("Keys")}>
                <pf-v6-tbody>
                    ${rows}
                </pf-v6-tbody>
            </pf-v6-table>`;
    }

    const remaining = (max_slots || 0) - keys.length;

    return html`
        <div class="pf-v6-c-card__header">
            <div class="pf-v6-c-card__header-main">
                <strong>${_("Keys")}</strong>
            </div>
            <div class="pf-v6-c-card__actions">
                <span class="key-slot-panel-remaining">
                    ${remaining < 6 ? (remaining ? cockpit.format(cockpit.ngettext("$0 slot remains", "$0 slots remain", remaining), remaining) : _("No available slots")) : nothing}
                </span>
                ${StorageButton({ onClick: () => add_dialog(client, block),
                    ariaLabel: _("Add"),
                    excuse: (keys.length == max_slots)
                        ? _("No free key slots")
                        : undefined,
                    children: html`<pf-v6-icon icon="plus" set="fas"></pf-v6-icon>` })}
            </div>
        </div>
        ${table}`;
}
