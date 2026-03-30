/*
 * Copyright (C) 2018 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

/* STORAGE DIALOGS - see original dialog.jsx for full documentation */

import cockpit from "cockpit";

import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import { show_modal_dialog, apply_modal_dialog } from "cockpit-components-dialog.js";

import {
    decode_filename, fmt_size, block_name, format_size_and_text, format_delay, for_each_async, get_byte_units,
    BTRFS_TOOL_MOUNT_PATH
} from "./utils.js";
import { fmt_to_html } from "utils.js";
import client from "./client.js";

import fsys_is_empty_sh from "./fsys-is-empty.sh";

const _ = cockpit.gettext;

// --- Field visibility ---

function is_visible(field: any, values: any): boolean {
    return !field.options || field.options.visible == undefined || field.options.visible(values);
}

// --- Form helper (inline) ---

function FormHelper({ helperText, helperTextInvalid }: { helperText?: string, helperTextInvalid?: string }): TemplateResult | typeof nothing {
    const text = helperTextInvalid || helperText;
    if (!text) return nothing;
    const cls = helperTextInvalid ? "pf-m-error" : "";
    return html`<div class="pf-v6-c-form__helper-text">
        <div class="pf-v6-c-helper-text">
            <div class="pf-v6-c-helper-text__item ${cls}">
                <span class="pf-v6-c-helper-text__item-text">${text}</span>
            </div>
        </div>
    </div>`;
}

// --- Field rendering ---

function render_field(field: any, values: any, errors: any, onChange: (tag: string) => void): TemplateResult | typeof nothing {
    const { tag, options } = field;
    if (!is_visible(field, values)) return nothing;

    const error = errors && errors[tag];
    const explanation = options && options.explanation;
    const validated = (tag && errors && errors[tag]) ? 'error' : 'default';

    function change(val: any) {
        values[tag] = val;
        onChange(tag);
    }

    return html`
        ${field.render(values[tag], change, validated, error)}
        ${FormHelper({ helperText: explanation, helperTextInvalid: validated === 'error' ? error : undefined })}`;
}

function render_row(field: any, values: any, errors: any, onChange: (tag: string) => void): TemplateResult | typeof nothing {
    const { title, options } = field;
    if (!is_visible(field, values)) return nothing;

    const field_elts = render_field(field, values, errors, onChange);
    let nested_elts: TemplateResult | typeof nothing = nothing;
    if (options && options.nested_fields) {
        if (field.is_group)
            nested_elts = html`${options.nested_fields.map((f: any) => render_field(f, values, errors, onChange))}`;
        else
            nested_elts = html`${make_rows(options.nested_fields, values, errors, onChange)}`;
    }

    let titleLabel: TemplateResult | string | typeof nothing = title;
    if (options?.widest_title) {
        titleLabel = html`<div class="widest-title">${options.widest_title}</div><div>${title}</div>`;
    }

    if (title || title === "") {
        return html`
            <pf-v6-form-group label=${titleLabel}>
                ${field_elts}
                ${nested_elts}
            </pf-v6-form-group>`;
    } else if (!field.bare) {
        return html`
            <pf-v6-form-group>
                ${field_elts}
                ${nested_elts}
            </pf-v6-form-group>`;
    } else {
        return field_elts;
    }
}

function make_rows(fields: any[], values: any, errors: any, onChange: (tag: string) => void): TemplateResult {
    return html`${fields.map(f => render_row(f, values, errors, onChange))}`;
}

// --- Dialog body ---

function render_body(def: any, fields: any[], values: any, errors: any, onChange: (tag: string) => void): TemplateResult {
    let error_alert: TemplateResult | typeof nothing = nothing;
    let displayErrors = errors;

    if (errors && errors.toString() != "[object Object]") {
        error_alert = html`<pf-v6-alert variant="danger" inline>${errors.toString()}</pf-v6-alert>`;
        displayErrors = null;
    }

    return html`
        ${error_alert}
        ${def.Body || nothing}
        ${fields.length > 0 ? html`
            <pf-v6-form horizontal @submit=${apply_modal_dialog}>
                ${make_rows(fields, values, displayErrors, onChange)}
            </pf-v6-form>
        ` : nothing}
        ${def.Teardown || nothing}`;
}

// --- Flatten nested fields ---

function flatten_fields(fields: any[]): any[] {
    return fields.reduce(
        (acc: any[], val: any) => acc.concat([val]).concat(
            val.options && val.options.nested_fields ? flatten_fields(val.options.nested_fields) : []),
        []);
}

// --- dialog_open ---

export const dialog_open = (def: any) => {
    const nested_fields = def.Fields || [];
    const fields = flatten_fields(nested_fields);
    const values: any = {};
    let confirmation: string | null = null;
    let confirmed = false;
    let errors: any = null;

    fields.forEach((f: any) => { values[f.tag] = f.initial_value });

    const update = () => { dlg.setProps(props()) };

    const props = () => ({
        id: "dialog",
        title: def.Title,
        titleIconVariant: (def.Action && (def.Action.Danger || def.Action.DangerButton)) ? "warning" : null,
        body: render_body(def, nested_fields, values, errors, (trigger: string) => {
            errors = null;
            if (def.update) def.update(self, values, trigger);
            update();
        }),
    });

    const update_footer = (running_title?: string, running_promise?: Promise<any>) => {
        dlg.setFooterProps(footer_props(running_title, running_promise));
    };

    function run_action(progress_callback: any, variant: any) {
        const func = () => {
            return validate(variant)
                .then((validated_values: any) => {
                    const visible_values: any = { variant };
                    fields.forEach((f: any) => {
                        if (is_visible(f, values))
                            visible_values[f.tag] = validated_values[f.tag];
                    });
                    if (def.Action.wrapper)
                        return def.Action.wrapper(visible_values, progress_callback, def.Action.action);
                    else
                        return def.Action.action(visible_values, progress_callback);
                })
                .catch((errs: any) => {
                    if (errs && errs.toString() != "[object Object]")
                        console.warn(errs.toString());
                    errors = errs;
                    update();
                    update_footer();
                    return Promise.reject();
                });
        };
        return client.run(func);
    }

    const footer_props = (running_title?: string, running_promise?: Promise<any>) => {
        const actions: any[] = [];

        function add_action(variant: any) {
            actions.push({
                caption: variant.Title,
                style: actions.length == 0 ? "primary" : "secondary",
                danger: def.Action.Danger || def.Action.DangerButton,
                disabled: (running_promise != null ||
                           (def.Action.disable_on_error && errors && errors.toString() != "[object Object]") ||
                           (confirmation && !confirmed)),
                clicked: (progress_callback: any) => run_action(progress_callback, variant.tag),
            });
        }

        if (def.Action) {
            if (def.Action.Title)
                add_action({ Title: def.Action.Title, tag: null });
            if (def.Action.Variants)
                for (const v of def.Action.Variants) add_action(v);
        }

        let extra: TemplateResult | null = null;
        if (confirmation) {
            extra = html`
                <label>
                    <input type="checkbox" id="dialog-confirm"
                           .checked=${confirmed}
                           @change=${(e: Event) => {
                               confirmed = (e.target as HTMLInputElement).checked;
                               update_footer();
                           }} />
                    ${confirmation}
                </label>`;
        } else if (def.Action && def.Action.Danger) {
            extra = html`
                <div>
                    <div class="pf-v6-c-helper-text">
                        <div class="pf-v6-c-helper-text__item pf-m-error">
                            <span class="pf-v6-c-helper-text__item-text">${def.Action.Danger}</span>
                        </div>
                    </div>
                </div>`;
        }

        return {
            idle_message: running_promise
                ? html`<span>${running_title}</span><span class="pf-v6-c-spinner pf-m-md dialog-wait-ct-spinner" role="progressbar"></span>`
                : null,
            extra_element: extra,
            actions,
            cancel_button: def.Action ? {} : { text: _("Close"), variant: "secondary" },
        };
    };

    const validate = (variant: any) => {
        const validated_values = { ...values };
        return Promise.all(fields.map((f: any) => {
            if (is_visible(f, values) && f.options && f.options.validate)
                return f.options.validate(validated_values[f.tag], validated_values, variant);
            else
                return null;
        })).then(results => {
            const errs: any = {};
            let scrolled = false;
            fields.forEach((f: any, i: number) => {
                if (results[i]) {
                    if (!scrolled) { show_field(f.tag); scrolled = true; }
                    errs[f.tag] = results[i];
                }
            });
            if (Object.keys(errs).length > 0) return Promise.reject(errs);
            return validated_values;
        });
    };

    const dlg = show_modal_dialog(props(), footer_props());

    function show_field(tag: string) {
        window.setTimeout(() => {
            const el = document.querySelector('#dialog [data-field="' + tag + '"]');
            if (el) el.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, 10);
    }

    const self: any = {
        run: (title: string, promise: Promise<any>) => {
            update_footer(title, promise);
            promise.then(
                () => update_footer(),
                (errs: any) => { if (errs) { errors = errs; update(); } update_footer() });
        },
        set_values: (new_vals: any) => { Object.assign(values, new_vals); update() },
        get_value: (tag: string) => values[tag],
        update_actions: (new_actions: any) => { Object.assign(def.Action, new_actions); update_footer() },
        set_nested_values: (key: string, new_vals: any) => { Object.assign(values[key], new_vals); update() },
        get_options: (tag: string) => { for (const f of fields) if (f.tag == tag) return f.options },
        set_options: (tag: string, new_options: any) => {
            fields.forEach((f: any) => { if (f.tag == tag) { Object.assign(f.options, new_options); update() } });
        },
        set_attribute: (name: string, value: any) => { def[name] = value; update() },
        add_danger: (danger: any) => { def.Action.Danger = html`${def.Action.Danger} ${danger}`; update() },
        need_confirmation: (conf: string | null) => {
            confirmation = conf;
            confirmed = false;
            def.Action.Danger = null;
            def.Action.DangerButton = true;
            update_footer();
        },
        show_field,
        close: () => { dlg.footerProps.dialog_done() },
    };

    for_each_async(def.Inits || [], (init: any) => {
        if (init) {
            const promise = init.func(self);
            self.run(init.title, promise);
            return promise;
        } else return Promise.resolve();
    });

    return self;
};

// --- FIELD TYPES ---

export const TextInput = (tag: string, title: string, options: any) => ({
    tag, title, options,
    initial_value: options.value || "",
    render: (val: string, change: (v: string) => void, validated: string) => html`
        <pf-v6-text-input data-field=${tag} data-field-type="text-input"
            aria-label=${title}
            .value=${val}
            ?disabled=${options.disabled}
            @input=${(e: InputEvent) => change((e.target as HTMLInputElement).value)}>
        </pf-v6-text-input>`,
});

export const PassInput = (tag: string, title: string, options: any) => ({
    tag, title, options,
    initial_value: options.value || "",
    render: (val: string, change: (v: string) => void, validated: string) => html`
        <storage-pass-input tag=${tag} title=${title}
            .val=${val} .options=${options}
            @change=${(e: CustomEvent) => change(e.detail)}>
        </storage-pass-input>`,
});

@customElement('storage-pass-input')
export class StoragePassInputElement extends LitElement {
    @property() accessor tag = '';
    @property() accessor title = '';
    @property({ attribute: false }) accessor val = '';
    @property({ attribute: false }) accessor options: any = {};
    @state() accessor #show = false;

    override createRenderRoot() { return this; }

    override render() {
        return html`
            <div class="pf-v6-c-input-group">
                <pf-v6-text-input data-field=${this.tag} data-field-type="text-input"
                    ?disabled=${this.options.disabled}
                    aria-label=${this.title}
                    autocomplete=${this.options.new_password ? "new-password" : nothing}
                    type=${this.#show ? "text" : "password"}
                    .value=${this.val}
                    @input=${(e: InputEvent) => this.dispatchEvent(new CustomEvent('change', { detail: (e.target as HTMLInputElement).value }))}>
                </pf-v6-text-input>
                <pf-v6-button variant="control" ?disabled=${this.options.disabled}
                    @click=${() => { this.#show = !this.#show }}>
                    <pf-v6-icon icon=${this.#show ? "eye-slash" : "eye"} set="fas"></pf-v6-icon>
                </pf-v6-button>
            </div>`;
    }
}

export const ComboBox = (tag: string, title: string, options: any) => ({
    tag, title, options,
    initial_value: options.value || "",
    render: (val: string, change: (v: string) => void) => html`
        <div data-field=${tag} data-field-type="combobox">
            <cockpit-typeahead-select
                .selected=${val}
                .selectOptions=${options.choices.map((entry: string) => ({ value: entry, content: entry }))}
                isCreatable
                @select=${(e: CustomEvent) => change(e.detail)}
                @clear=${() => change("")}>
            </cockpit-typeahead-select>
        </div>`,
});

export const SelectOne = (tag: string, title: string, options: any) => ({
    tag, title, options,
    initial_value: options.value || options.choices[0].value,
    render: (val: any, change: (v: any) => void) => html`
        <div data-field=${tag} data-field-type="select" data-value=${val}>
            <select aria-label=${tag}
                    @change=${(e: Event) => change((e.target as HTMLSelectElement).value)}>
                ${options.choices.map((c: any) => html`
                    <option value=${c.value} ?disabled=${c.disabled} ?selected=${val === c.value}>
                        ${c.title}
                    </option>`)}
            </select>
        </div>`,
});

export const SelectOneRadio = (tag: string, title: string, options: any) => ({
    tag, title, options,
    initial_value: options.value || options.choices[0].value,
    hasNoPaddingTop: true,
    render: (val: any, change: (v: any) => void) => {
        const fields = options.choices.map((c: any) => html`
            <label>
                <input type="radio" name=${tag} data-data=${c.value}
                       id="${tag}.${c.value}"
                       .checked=${val == c.value}
                       @change=${() => change(c.value)} />
                ${c.title}
            </label>`);

        return options.vertical
            ? html`<div data-field=${tag} data-field-type="select-radio">${fields}</div>`
            : html`<div class="pf-v6-l-split pf-m-gutter" data-field=${tag} data-field-type="select-radio">${fields}</div>`;
    },
});

export const SelectRow = (tag: string, headers: string[], options: any) => ({
    tag, title: null, options,
    initial_value: options.value || options.choices[0].value,
    render: (val: any, change: (v: any) => void) => html`
        <table data-field=${tag} data-field-type="select-row" class="dialog-select-row-table">
            <pf-v6-thead><pf-v6-tr>${headers.map((h: string) => html`<pf-v6-th>${h}</pf-v6-th>`)}</pf-v6-tr></pf-v6-thead>
            <pf-v6-tbody>
                ${options.choices.map((row: any) => html`
                    <pf-v6-tr @mousedown=${(ev: MouseEvent) => { if (ev.button === 0) change(row.value) }}
                        class=${row.value == val ? "highlight-ct" : ""}>
                        ${row.columns.map((c: any) => html`<pf-v6-td>${c}</pf-v6-td>`)}
                    </pf-v6-tr>`)}
            </pf-v6-tbody>
        </pf-v6-table>`,
});

function nice_block_name(block: any) {
    return block_name(client.blocks[block.CryptoBackingDevice] || block);
}

export const SelectSpaces = (tag: string, title: string, options: any) => ({
    tag, title, options,
    initial_value: options.value || [],
    hasNoPaddingTop: options.spaces.length == 0,
    render: (val: any[], change: (v: any[]) => void) => {
        if (options.spaces.length === 0)
            return html`<span class="text-danger">${options.empty_warning}</span>`;

        return html`
            <div class="pf-v6-c-data-list pf-m-compact" data-field=${tag} data-field-type="select-spaces">
                ${options.spaces.map((spc: any) => {
                    const selected = val.indexOf(spc) >= 0;
                    const block = spc.block ? nice_block_name(spc.block) : "";
                    const desc = block === spc.desc ? "" : spc.desc;
                    const key = block || desc;

                    return html`
                        <div class="pf-v6-c-data-list__item" data-space-name=${key}>
                            <div class="pf-v6-c-data-list__item-row">
                                <div class="pf-v6-c-data-list__item-control">
                                    <div class="pf-v6-c-data-list__check">
                                        <input type="checkbox"
                                               id="${(spc.block ? spc.block.Device : spc.desc) + '-row-checkbox'}"
                                               .checked=${selected}
                                               ?disabled=${options.min_selected && selected && val.length <= options.min_selected}
                                               @change=${(e: Event) => {
                                                   const checked = (e.target as HTMLInputElement).checked;
                                                   if (checked && !selected)
                                                       change(options.spaces.filter((v: any) => val.indexOf(v) >= 0 || v == spc));
                                                   else if (!checked && selected)
                                                       change(val.filter((v: any) => v != spc));
                                               }} />
                                    </div>
                                </div>
                                <div class="pf-v6-c-data-list__cell select-space-name">
                                    ${format_size_and_text(spc.size, desc)}
                                </div>
                                <div class="pf-v6-c-data-list__cell select-space-details" style="text-align: end">
                                    ${block}
                                </div>
                            </div>
                        </div>`;
                })}
            </div>`;
    },
});

export const SelectSpace = (tag: string, title: string, options: any) => ({
    tag, title, options,
    initial_value: null,
    render: (val: any, change: (v: any) => void) => {
        if (options.spaces.length === 0)
            return html`<span class="text-danger">${options.empty_warning}</span>`;

        return html`
            <div class="pf-v6-c-data-list pf-m-compact" data-field=${tag} data-field-type="select-spaces">
                ${options.spaces.map((spc: any) => {
                    const block = spc.block ? nice_block_name(spc.block) : "";
                    const desc = block === spc.desc ? "" : spc.desc;
                    const key = block || desc;

                    return html`
                        <div class="pf-v6-c-data-list__item" data-space-name=${key}>
                            <div class="pf-v6-c-data-list__item-row">
                                <div class="pf-v6-c-data-list__item-control">
                                    <div class="pf-v6-c-data-list__check">
                                        <input type="radio" name="space" .checked=${val == spc}
                                               @change=${(e: Event) => { if ((e.target as HTMLInputElement).checked) change(spc) }} />
                                    </div>
                                </div>
                                <div class="pf-v6-c-data-list__cell select-space-name">
                                    ${format_size_and_text(spc.size, desc)}
                                </div>
                                <div class="pf-v6-c-data-list__cell select-space-details" style="text-align: end">
                                    ${block}
                                </div>
                            </div>
                        </div>`;
                })}
            </div>`;
    },
});

export const CheckBoxes = (tag: string, title: string, options: any) => ({
    tag, title, options,
    initial_value: options.value || {},
    hasNoPaddingTop: true,
    render: (val: any, change: (v: any) => void) => {
        const fieldset = options.fields.map((field: any) => {
            const ftag = tag + "." + field.tag;
            const fval = val[field.tag] !== undefined ? val[field.tag] : false;
            const fchange = (newval: any) => { val[field.tag] = newval; change(val) };

            if (field.type === undefined || field.type == "checkbox") {
                return html`
                    <label data-field=${ftag} data-field-type="checkbox">
                        <input type="checkbox" id=${ftag}
                               .checked=${fval}
                               ?disabled=${field.disabled}
                               @change=${(e: Event) => fchange((e.target as HTMLInputElement).checked)} />
                        ${field.title}
                        ${field.tooltip ? html`
                            <pf-v6-popover>
                                <pf-v6-button slot="trigger" variant="link" class="dialog-item-tooltip">
                                    <pf-v6-icon icon="question-circle" set="fas"></pf-v6-icon>
                                </pf-v6-button>
                                ${field.tooltip}
                            </pf-v6-popover>` : nothing}
                    </label>`;
            } else if (field.type == "checkboxWithInput") {
                return html`
                    <div data-field=${ftag} data-field-type="text-input-checked">
                        <label>
                            <input type="checkbox" id=${ftag}
                                   .checked=${fval !== false}
                                   @change=${(e: Event) => fchange((e.target as HTMLInputElement).checked ? "" : false)} />
                            ${field.title}
                        </label>
                        ${fval !== false ? html`
                            <pf-v6-text-input id="${ftag}-input" .value=${fval}
                                @input=${(e: InputEvent) => fchange((e.target as HTMLInputElement).value)}>
                            </pf-v6-text-input>` : nothing}
                    </div>`;
            }
            return nothing;
        });
        return html`${fieldset}`;
    },
});

export const Skip = (className: string, options?: any) => ({
    tag: false,
    title: null,
    options,
    initial_value: false,
    render: () => html`<div class=${className}></div>`,
});

export const Message = (text: string, options?: any) => ({
    options,
    render: () => html`
        <div class="pf-v6-c-helper-text">
            <div class="pf-v6-c-helper-text__item">
                <pf-v6-icon icon="info" set="fas"></pf-v6-icon>
                <span class="pf-v6-c-helper-text__item-text">${text}</span>
            </div>
        </div>`,
});

// --- SizeSlider ---

function size_slider_round(value: number, round: any): number {
    if (round) {
        if (typeof round == "function") value = round(value);
        else value = Math.round(value / round) * round;
    } else {
        value = Math.round(value);
    }
    return value;
}

@customElement('storage-size-slider')
export class SizeSliderElement extends LitElement {
    @property({ type: Number }) accessor val: any = 0;
    @property({ type: Number }) accessor max = 0;
    @property({ type: Number }) accessor min = 0;
    @property({ attribute: false }) accessor round: any = null;
    @property() accessor tag = '';

    #units: any[] = [];
    @state() accessor #unit = 1;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#units = get_byte_units(this.val || this.max);
        this.#unit = this.#units.find((u: any) => u.selected).factor;
    }

    override render() {
        const min = this.min || 0;

        let slider_val: number;
        let text_val: string;
        if (this.val.text && this.val.unit) {
            slider_val = Number(this.val.text) * this.val.unit;
            text_val = this.val.text;
        } else {
            slider_val = this.val;
            text_val = cockpit.format_number(this.val / this.#unit);
        }

        return html`
            <div class="pf-v6-l-grid pf-m-gutter size-slider">
                <div class="pf-v6-l-grid__item pf-m-12-col pf-m-8-col-on-sm">
                    <input type="range" min=${min} max=${this.max} step=${(this.max - min) / 500}
                           .value=${String(slider_val)}
                           @input=${(e: Event) => {
                               const f = Number((e.target as HTMLInputElement).value);
                               this.dispatchEvent(new CustomEvent('change', {
                                   detail: Math.max(min, size_slider_round(f, this.round))
                               }));
                           }} />
                </div>
                <div class="pf-v6-l-grid__item pf-m-6-col pf-m-2-col-on-sm">
                    <pf-v6-text-input class="size-text" .value=${text_val}
                        @input=${(e: InputEvent) => {
                            this.dispatchEvent(new CustomEvent('change', {
                                detail: { text: (e.target as HTMLInputElement).value, unit: this.#unit }
                            }));
                        }}>
                    </pf-v6-text-input>
                </div>
                <div class="pf-v6-l-grid__item pf-m-6-col pf-m-2-col-on-sm">
                    <select class="size-unit" aria-label=${this.tag}
                            @change=${(e: Event) => {
                                const u = Number((e.target as HTMLSelectElement).value);
                                if (this.val.unit)
                                    this.dispatchEvent(new CustomEvent('change', { detail: { text: this.val.text, unit: u } }));
                                else
                                    this.dispatchEvent(new CustomEvent('change', {
                                        detail: size_slider_round(this.val / this.#unit * u, this.round)
                                    }));
                                this.#unit = u;
                            }}>
                        ${this.#units.map((u: any) => html`
                            <option value=${u.factor} ?selected=${u.factor === this.#unit}>${u.name}</option>`)}
                    </select>
                </div>
            </div>`;
    }
}

export const SizeSlider = (tag: string, title: string, options: any) => {
    const validate = (val: any, vals: any) => {
        let msg = null;

        if (val.text && val.unit) {
            const unit = val.unit;
            val = Number(val.text) * unit;

            const sanitize = (limit: number) => {
                const fmt = cockpit.format_number(limit / unit);
                const parse = +fmt * unit;
                if (val == parse) val = limit;
            };
            sanitize(all_options.min || 0);
            sanitize(all_options.max);
            val = size_slider_round(val, all_options.round);
            vals[tag] = val;
        }

        if (isNaN(val)) msg = _("Size must be a number");
        else if (val === 0) msg = _("Size cannot be zero");
        else if (val < 0) msg = _("Size cannot be negative");
        else if (!options.allow_infinite && val > options.max) msg = _("Size is too large");
        else if (options.min !== undefined && val < options.min)
            msg = cockpit.format(_("Size must be at least $0"), fmt_size(options.min));
        else if (options.validate) msg = options.validate(val, vals);
        return msg;
    };

    const all_options = Object.assign({}, options, { validate });

    return {
        tag, title,
        options: all_options,
        initial_value: options.value || options.max || 0,
        render: (val: any, change: (v: any) => void) => html`
            <div data-field=${tag} data-field-type="size-slider">
                <storage-size-slider .val=${val} .max=${all_options.max} .min=${all_options.min}
                    .round=${all_options.round} tag=${tag}
                    @change=${(e: CustomEvent) => change(e.detail)}>
                </storage-size-slider>
            </div>`,
    };
};

export const Group = (title: string, fields: any[]) => ({
    tag: null, title,
    is_group: true,
    hasNoPaddingTop: true,
    options: { nested_fields: fields },
    render: () => nothing,
});

// --- Usage messages ---

const teardown_block_name = (use: any) => {
    const block_stratis = client.blocks_stratis_fsys[use.block.path];
    const block_btrfs = client.blocks_fsys_btrfs[use.block.path];
    let name;
    if (block_stratis) name = block_stratis.Devnode;
    else if (block_btrfs && use.name) name = use.name;
    else name = block_name(client.blocks[use.block.CryptoBackingDevice] || use.block);
    return name.replace(/^\/dev\//, "");
};

export const BlockingMessage = (usage: any[]) => {
    const usage_desc: any = {
        pvol: _("physical volume of LVM2 volume group"),
        "mdraid-member": _("member of MDRAID device"),
        vdo: _("backing device for VDO device"),
        "stratis-pool-member": _("member of Stratis pool"),
        mounted: _("Filesystem outside the target"),
        "btrfs-device": _("device of btrfs volume"),
    };

    const rows = usage.filter(use => use.blocking && use.block).map(use => html`
        <pf-v6-tr>
            <pf-v6-td>${teardown_block_name(use)}</pf-v6-td>
            <pf-v6-td>${use.location || "-"}</pf-v6-td>
            <pf-v6-td>${usage_desc[use.usage] || "-"}</pf-v6-td>
        </pf-v6-tr>`);

    return html`
        <div>
            <div class="pf-v6-c-helper-text">
                <div class="pf-v6-c-helper-text__item pf-m-warning">
                    <span class="pf-v6-c-helper-text__item-text">${_("This device is currently in use.")}</span>
                </div>
            </div>
            <pf-v6-table compact>
                <pf-v6-thead><pf-v6-tr><pf-v6-th>${_("Device")}</pf-v6-th><pf-v6-th>${_("Location")}</pf-v6-th><pf-v6-th>${_("Use")}</pf-v6-th></pf-v6-tr></pf-v6-thead>
                <pf-v6-tbody>${rows}</pf-v6-tbody>
            </pf-v6-table>
        </div>`;
};

function is_expected_unmount(usage: any[], expect_single_unmount: string) {
    return (expect_single_unmount && usage.length == 1 &&
            usage[0].usage == "mounted" && usage[0].location == expect_single_unmount);
}

export const TeardownMessage = (usage: any, expect_single_unmount?: string) => {
    if (!usage.Teardown) return null;

    if (client.in_anaconda_mode() && !expect_single_unmount)
        return AnacondaTeardownMessage(usage);

    if (is_expected_unmount(usage, expect_single_unmount!))
        return StopProcessesMessage({ mount_point: expect_single_unmount!, users: usage[0].users });

    const rows: TemplateResult[] = [];
    usage.forEach((use: any) => {
        if (use.block) {
            const name = teardown_block_name(use);
            let location = use.location;
            if (location && location.startsWith(BTRFS_TOOL_MOUNT_PATH)) return;
            if (use.usage == "mounted") {
                location = client.strip_mount_point_prefix(location);
                if (location === false) location = _("(Not part of target)");
            }
            rows.push(html`
                <pf-v6-tr>
                    <pf-v6-td>${name}</pf-v6-td>
                    <pf-v6-td>${location || "-"}</pf-v6-td>
                    <pf-v6-td>${use.actions.length ? use.actions.join(", ") : "-"}</pf-v6-td>
                    <pf-v6-td style="text-align: end">${UsersPopover(use.users || [])}</pf-v6-td>
                </pf-v6-tr>`);
        }
    });

    if (rows.length == 0) return null;

    return html`
        <div class="modal-footer-teardown">
            <p>${_("These changes will be made:")}</p>
            <pf-v6-table compact>
                <pf-v6-thead><pf-v6-tr>
                    <pf-v6-th>${_("Device")}</pf-v6-th><pf-v6-th>${_("Location")}</pf-v6-th>
                    <pf-v6-th>${_("Action")}</pf-v6-th><pf-v6-th></pf-v6-th>
                </pf-v6-tr></pf-v6-thead>
                <pf-v6-tbody>${rows}</pf-v6-tbody>
            </pf-v6-table>
        </div>`;
};

function AnacondaTeardownMessage(usage: any[]) {
    const rows = usage
        .filter((use: any) => use.data_warning)
        .map((use: any) => html`
            <pf-v6-tr>
                <pf-v6-td class="pf-v6-u-font-weight-bold">${teardown_block_name(use)}</pf-v6-td>
                <pf-v6-td>${client.strip_mount_point_prefix(use.location) || use.block.IdLabel || "-"}</pf-v6-td>
                <pf-v6-td>${use.data_warning}</pf-v6-td>
            </pf-v6-tr>`);

    if (rows.length == 0) return nothing;

    return html`
        <div class="modal-footer-teardown">
            <div class="pf-v6-c-helper-text">
                <div class="pf-v6-c-helper-text__item pf-m-error">
                    <span class="pf-v6-c-helper-text__item-text">${_("Important data might be deleted:")}</span>
                </div>
            </div>
            <pf-v6-table compact><pf-v6-tbody>${rows}</pf-v6-tbody></pf-v6-table>
        </div>`;
}

function UsersPopover(users: any[]): TemplateResult {
    const max = 10;
    const services = users.filter((u: any) => u.unit);
    const processes = users.filter((u: any) => u.pid);

    return html`
        <pf-v6-popover>
            <pf-v6-button slot="trigger" variant="link"
                style="visibility: ${users.length == 0 ? 'hidden' : 'visible'}">
                <pf-v6-icon icon="exclamation-triangle" set="fas" class="ct-icon-exclamation-triangle"></pf-v6-icon>
                ${_("Currently in use")}
            </pf-v6-button>
            ${services.length > 0 ? html`
                <p><b>${_("Services using the location")}</b></p>
                <ul>${services.slice(0, max).map((u: any) => html`<li>${u.unit.replace(/\.service$/, "")}</li>`)}
                    ${services.length > max ? html`<li>...</li>` : nothing}</ul>
            ` : nothing}
            ${services.length > 0 && processes.length > 0 ? html`<br />` : nothing}
            ${processes.length > 0 ? html`
                <p><b>${_("Processes using the location")}</b></p>
                <ul>${processes.slice(0, max).map((u: any) => html`<li>${u.comm} (user: ${u.user}, pid: ${u.pid})</li>`)}
                    ${processes.length > max ? html`<li>...</li>` : nothing}</ul>
            ` : nothing}
        </pf-v6-popover>`;
}

export function teardown_danger_message(usage: any[], expect_single_unmount?: string) {
    if (is_expected_unmount(usage, expect_single_unmount!))
        return stop_processes_danger_message(usage[0].users);

    const usage_with_users = usage.filter((u: any) => u.users);
    const n_processes = usage_with_users.reduce((sum: number, u: any) => sum + u.users.filter((u: any) => u.pid).length, 0);
    const n_services = usage_with_users.reduce((sum: number, u: any) => sum + u.users.filter((u: any) => u.unit).length, 0);
    if (n_processes > 0 && n_services > 0) return _("Related processes and services will be forcefully stopped.");
    if (n_processes > 0) return _("Related processes will be forcefully stopped.");
    if (n_services > 0) return _("Related services will be forcefully stopped.");
    return null;
}

export function init_teardown_usage(client: any, usage: any, expect_single_unmount?: string) {
    return {
        title: _("Checking filesystem usage"),
        func: async function(dlg: any) {
            let have_data = false;
            for (const u of usage) {
                if (u.usage == "mounted")
                    u.users = await client.find_mount_users(u.location);
                if (client.in_anaconda_mode() && !expect_single_unmount && u.block) {
                    if (u.block.IdUsage == "filesystem" &&
                        ["xfs", "ext2", "ext3", "ext4", "btrfs", "vfat", "ntfs"].indexOf(u.block.IdType) >= 0) {
                        const empty = await cockpit.script(fsys_is_empty_sh,
                            [decode_filename(u.block.PreferredDevice)],
                            { superuser: "require", err: "message" });
                        if (empty.trim() != "yes") {
                            try {
                                const info = JSON.parse(empty);
                                u.data_warning = cockpit.format(_("$0 used, $1 total"),
                                    fmt_size((info.total - info.free) * info.unit),
                                    fmt_size(info.total * info.unit));
                            } catch {
                                u.data_warning = _("Device contains unrecognized data");
                            }
                        }
                    } else if (u.block.IdUsage == "crypto" && !client.blocks_cleartext[u.block.path]) {
                        u.data_warning = _("Locked encrypted device might contain data");
                    } else if (!client.blocks_ptable[u.block.path] &&
                               u.block.IdUsage && u.block.IdUsage != "raid") {
                        u.data_warning = _("Device contains unrecognized data");
                    }
                    if (u.data_warning) have_data = true;
                }
            }

            if (have_data) {
                usage.Teardown = true;
                dlg.need_confirmation(_("I confirm I want to lose this data forever"));
            } else if (client.in_anaconda_mode() && !expect_single_unmount) {
                dlg.need_confirmation(null);
            } else {
                const msg = teardown_danger_message(usage, expect_single_unmount);
                if (msg) dlg.add_danger(msg);
            }
            dlg.set_attribute("Teardown", TeardownMessage(usage, expect_single_unmount));
        }
    };
}

export const StopProcessesMessage = ({ mount_point, users }: { mount_point: string, users: any[] }) => {
    if (!users || users.length == 0) return null;

    const processes = users.filter((u: any) => u.pid);
    const services = users.filter((u: any) => u.unit);

    return html`
        <div class="modal-footer-teardown">
            ${processes.length > 0 ? html`
                <p>${fmt_to_html(_("The mount point $0 is in use by these processes:"), html`<b>${mount_point}</b>`)}</p>
                <pf-v6-table compact>
                    <pf-v6-thead><pf-v6-tr><pf-v6-th>${_("PID")}</pf-v6-th><pf-v6-th>${_("Command")}</pf-v6-th><pf-v6-th>${_("User")}</pf-v6-th><pf-v6-th>${_("Started")}</pf-v6-th></pf-v6-tr></pf-v6-thead>
                    <pf-v6-tbody>${processes.map((u: any) => html`
                        <pf-v6-tr>
                            <pf-v6-td>${u.pid}</pf-v6-td>
                            <pf-v6-td style="word-break: break-word">${u.cmd.substring(0, 100)}</pf-v6-td>
                            <pf-v6-td>${u.user || "-"}</pf-v6-td>
                            <pf-v6-td style="white-space: nowrap">${format_delay(-u.since * 1000)}</pf-v6-td>
                        </pf-v6-tr>`)}</pf-v6-tbody>
                </pf-v6-table>
            ` : nothing}
            ${processes.length > 0 && services.length > 0 ? html`<br />` : nothing}
            ${services.length > 0 ? html`
                <p>${fmt_to_html(_("The mount point $0 is in use by these services:"), html`<b>${mount_point}</b>`)}</p>
                <pf-v6-table compact>
                    <pf-v6-thead><pf-v6-tr><pf-v6-th>${_("Service")}</pf-v6-th><pf-v6-th>${_("Command")}</pf-v6-th><pf-v6-th>${_("Description")}</pf-v6-th><pf-v6-th>${_("Started")}</pf-v6-th></pf-v6-tr></pf-v6-thead>
                    <pf-v6-tbody>${services.map((u: any) => html`
                        <pf-v6-tr>
                            <pf-v6-td style="word-break: break-word">${u.unit.replace(/\.service$/, "")}</pf-v6-td>
                            <pf-v6-td style="word-break: break-word">${u.cmd.substring(0, 100)}</pf-v6-td>
                            <pf-v6-td style="word-break: break-word">${u.desc || ""}</pf-v6-td>
                            <pf-v6-td style="white-space: nowrap">${format_delay(-u.since * 1000)}</pf-v6-td>
                        </pf-v6-tr>`)}</pf-v6-tbody>
                </pf-v6-table>
            ` : nothing}
        </div>`;
};

export const stop_processes_danger_message = (users: any[]) => {
    const n_processes = users.filter((u: any) => u.pid).length;
    const n_services = users.filter((u: any) => u.unit).length;
    if (n_processes > 0 && n_services > 0) return _("The listed processes and services will be forcefully stopped.");
    if (n_processes > 0) return _("The listed processes will be forcefully stopped.");
    if (n_services > 0) return _("The listed services will be forcefully stopped.");
    return null;
};

declare global {
    interface HTMLElementTagNameMap {
        'storage-pass-input': StoragePassInputElement;
        'storage-size-slider': SizeSliderElement;
    }
}
