/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { html } from 'lit';

import { has_errors } from "./dialog-utils.ts";
import { show_modal_dialog, apply_modal_dialog } from "cockpit-components-dialog.ts";
import * as timeformat from "timeformat";

const _ = cockpit.gettext;

export function account_expiration_dialog(account: { name: string }, expire_date: Date | null) {
    let dlg: ReturnType<typeof show_modal_dialog> | null = null;

    const parts = _("Expire account on");

    const state = {
        mode: expire_date ? "expires" : "never",
        before: parts,
        date: expire_date?.toISOString().substring(0, 10) ?? ""
    };

    let errors: Record<string, string | undefined> = {};

    function change(field: string, value: string) {
        (state as Record<string, string>)[field] = value;
        errors = {};
        update();
    }

    function validate() {
        errors = {};

        if (state.mode == "expires") {
            if (!state.date)
                errors.date = _("Please specify an expiration date");
            else {
                const date = new Date(state.date + "T12:00:00Z");
                if (isNaN(date.getTime()) || date.getTime() < 0)
                    errors.date = _("Invalid expiration date");
            }
        }

        return !has_errors(errors);
    }

    function update() {
        const props = {
            id: "account-expiration",
            title: _("Account expiration"),
            body: html`
                <form class="expiration-modal pf-v6-c-form" @submit=${apply_modal_dialog}>
                    <div class="pf-v6-c-form__group" data-validated=${errors?.date ? "error" : "default"}>
                        <label>
                            <input type="radio" name="mode" id="account-expiration-never"
                                .checked=${state.mode === "never"}
                                @change=${() => change("mode", "never")} />
                            ${_("Never expire account")}
                        </label>
                        <label>
                            <input type="radio" name="mode" id="account-expiration-expires"
                                .checked=${state.mode === "expires"}
                                @change=${() => change("mode", "expires")} />
                            <span class="pf-v6-l-flex">
                                <span>${state.before}</span>
                                <input type="date" id="account-expiration-input"
                                    .value=${state.date}
                                    ?disabled=${state.mode !== "expires"}
                                    @change=${(e: Event) => change("date", (e.target as HTMLInputElement).value)}
                                    @blur=${() => { validate(); update() }} />
                            </span>
                        </label>
                        <cockpit-form-helper .helperTextInvalid=${errors?.date || ''}></cockpit-form-helper>
                    </div>
                </form>`
        };

        const footer = {
            actions: [
                {
                    caption: _("Change"),
                    style: "primary",
                    clicked: () => {
                        if (validate()) {
                            const prog = ["/usr/sbin/usermod", "-e"];
                            if (state.mode == "expires") {
                                const date = new Date(state.date + "T12:00:00Z");
                                prog.push(date.toISOString().substring(0, 10));
                            } else
                                prog.push("");
                            prog.push(account.name);
                            return cockpit.spawn(prog, { superuser: "require", err: "message" });
                        } else {
                            update();
                            return Promise.reject();
                        }
                    }
                }
            ]
        };

        if (!dlg)
            dlg = show_modal_dialog(props, footer);
        else {
            dlg.setProps(props);
            dlg.setFooterProps(footer);
        }
    }

    update();
}

export function password_expiration_dialog(account: { name: string }, expire_days: string | number | null) {
    let dlg: ReturnType<typeof show_modal_dialog> | null = null;

    /* TRANSLATORS: This is split up and therefore cannot use ngettext plurals */
    const parts = _("Require password change every $0 days").split("$0");

    if (parseInt(String(expire_days)) >= 99999)
        expire_days = null;

    const state = {
        mode: expire_days ? "expires" : "never",
        before: parts[0],
        after: parts[1],
        days: expire_days || ""
    };

    let errors: Record<string, string | undefined> = {};

    function change(field: string, value: string) {
        (state as Record<string, string>)[field] = value;
        update();
    }

    function validate() {
        errors = {};

        if (state.mode == "expires") {
            const days = parseInt(String(state.days));
            if (isNaN(days) || days < 0)
                errors.days = _("Invalid number of days");
        }

        return !has_errors(errors);
    }

    function update() {
        const props = {
            id: "password-expiration",
            title: _("Password expiration"),
            body: html`
                <form class="expiration-modal pf-v6-c-form" @submit=${apply_modal_dialog}>
                    <div class="pf-v6-c-form__group">
                        <label>
                            <input type="radio" name="mode" id="password-expiration-never"
                                .checked=${state.mode === "never"}
                                @change=${() => change("mode", "never")} />
                            ${_("Never expire password")}
                        </label>
                        <label>
                            <input type="radio" name="mode" id="password-expiration-expires"
                                .checked=${state.mode === "expires"}
                                @change=${() => change("mode", "expires")} />
                            <span id="password-expiration-before">${state.before}</span>
                            <input type="text" class="pf-v6-c-form-control size-text-ct"
                                id="password-expiration-input"
                                data-validated=${errors?.days ? "error" : "default"}
                                .value=${String(state.days)}
                                ?disabled=${state.mode !== "expires"}
                                @input=${(e: Event) => change("days", (e.target as HTMLInputElement).value)} />
                            <span id="password-expiration-after">${state.after}</span>
                        </label>
                        <cockpit-form-helper .helperTextInvalid=${errors?.days || ''}></cockpit-form-helper>
                    </div>
                </form>`,
            variant: "small"
        };

        const footer = {
            actions: [
                {
                    caption: _("Change"),
                    style: "primary",
                    clicked: () => {
                        if (validate()) {
                            const days = state.mode == "expires" ? parseInt(String(state.days)) : 99999;
                            return cockpit.spawn(["passwd", "-x", String(days), account.name],
                                { superuser: "require", err: "message" });
                        } else {
                            update();
                            return Promise.reject();
                        }
                    }
                }
            ]
        };

        if (!dlg)
            dlg = show_modal_dialog(props, footer);
        else {
            dlg.setProps(props);
            dlg.setFooterProps(footer);
        }
    }

    update();
}
