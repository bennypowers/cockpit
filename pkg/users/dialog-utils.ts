/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { html, type TemplateResult } from 'lit';

import { show_modal_dialog } from "cockpit-components-dialog.ts";

const _ = cockpit.gettext;

export function validated(errors: Record<string, string | undefined> | undefined, error_key: string, content: TemplateResult): TemplateResult {
    const error = errors?.[error_key];
    return html`
        <div class=${error ? "ct-validation-wrapper has-error" : "ct-validation-wrapper"}>
            ${content}
            ${error ? html`<span class="help-block dialog-error">${error}</span>` : ''}
        </div>`;
}

export function has_errors(errors: Record<string, string | null | undefined>): boolean {
    for (const field in errors) {
        if (errors[field])
            return true;
    }
    return false;
}

function show_error_dialog(title: string, message: string) {
    const props = {
        id: "error-popup",
        title,
        body: html`<p>${message}</p>`
    };

    const footer = {
        actions: [],
        cancel_button: { text: _("Close"), variant: "secondary" }
    };

    show_modal_dialog(props, footer);
}

export function show_unexpected_error(error: Error | string) {
    show_error_dialog(_("Unexpected error"), typeof error === 'string' ? error : error.message || String(error));
}

export function is_valid_char_name(c: string): boolean {
    return (c >= 'a' && c <= 'z') ||
        (c >= 'A' && c <= 'Z') ||
        (c >= '0' && c <= '9') ||
        c == '.' || c == '_' || c == '-';
}
