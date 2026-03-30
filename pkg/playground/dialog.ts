/*
 * Copyright (C) 2025 Red Hat, Inc.
 *
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import '../lib/patternfly/patternfly-6-cockpit.scss';

import { type Dialogs, dialogsContext } from 'dialogs.ts';
import 'dialogs.ts';

import {
    createDialogState, DialogState,
    createDialogState_async,
    DialogError,
    DialogErrorMessage,
    DialogHelperText,
    DialogTextInput,
    DialogCheckbox,
    DialogRadioSelect,
    DialogDropdownSelect, DialogDropdownSelectObject,
    DialogActionButton, DialogCancelButton,
    type DialogField,
} from 'cockpit/dialog';

import 'cockpit-dark-theme'; // once per page
import 'page.scss';

function ListTemplate<T>(
    label: string,
    field: DialogField<T[]>,
    Component: (f: DialogField<T>) => TemplateResult,
    init: T,
): TemplateResult {
    return html`
        <div class="pf-v6-c-form__group" id=${field.id()}>
            <label class="pf-v6-c-form__label">
                <span class="pf-v6-c-form__label-text">${label}</span>
            </label>
            <div class="pf-v6-c-form__group-control">
                ${field.map((f: DialogField<T>, i: number) => html`
                    <div class="pf-v6-l-split">
                        <div class="pf-v6-l-split__item pf-m-fill">
                            ${Component(f)}
                        </div>
                        <div class="pf-v6-l-split__item">
                            <button class="pf-v6-c-button pf-m-link"
                                    id=${f.id("remove")}
                                    @click=${() => field.remove(i)}>
                                Remove
                            </button>
                        </div>
                    </div>
                `)}
                ${DialogHelperText(field)}
                <button class="pf-v6-c-button pf-m-link"
                        id=${field.id("add")}
                        @click=${() => field.add(init)}>
                    Add
                </button>
            </div>
        </div>`;
}

function StringList(field: DialogField<string[]>, label: string): TemplateResult {
    return ListTemplate(label, field, (f: DialogField<string>) => DialogTextInput(f), "");
}

interface Name {
    name: string;
    _length_cache: Record<string, number>;
}

function NameInput(f: DialogField<Name>): TemplateResult {
    return DialogTextInput(f.sub("name"));
}

function validate_Name(field: DialogField<Name>, countAsyncValidation: () => void) {
    const { _length_cache } = field.get();
    field.sub("name").validate_async(1000, async (n: string) => {
        await async_sleep(2000);
        countAsyncValidation();
        _length_cache[n] = n.length;
        if (n.length % 2)
            return "Must have even number of characters";
    });
}

function NameList(field: DialogField<Name[]>, label: string): TemplateResult {
    return ListTemplate(label, field, NameInput, { name: "", _length_cache: {} });
}

function OptionalTextInputTemplate(
    field_label: string,
    checkbox_label: string,
    field: DialogField<false | string>,
): TemplateResult {
    const val = field.get();
    let body: TemplateResult;

    if (val === false) {
        body = html`
            <div class="pf-v6-c-check">
                <input class="pf-v6-c-check__input" type="checkbox" id=${field.id("checkbox")}
                       .checked=${false}
                       @change=${() => field.set("")} />
                <label class="pf-v6-c-check__label" for=${field.id("checkbox")}>${checkbox_label}</label>
            </div>`;
    } else {
        body = html`
            <div class="pf-v6-c-check">
                <input class="pf-v6-c-check__input" type="checkbox" id=${field.id("checkbox")}
                       checked
                       @change=${() => field.set(false)} />
                <label class="pf-v6-c-check__label" for=${field.id("checkbox")}>${checkbox_label}</label>
            </div>
            ${DialogTextInput(field.at(val))}`;
    }

    return html`
        <div class="pf-v6-c-form__group">
            <label class="pf-v6-c-form__label">
                <span class="pf-v6-c-form__label-text">${field_label}</span>
            </label>
            <div class="pf-v6-c-form__group-control">
                ${body}
                ${DialogHelperText(field)}
            </div>
        </div>`;
}

function async_sleep(n: number) {
    return new Promise(resolve => {
        window.setTimeout(resolve, n);
    });
}

interface Color {
    name: string;
    red: number;
    green: number;
    blue: number;
}

const colors: Color[] = [
    { name: "red", red: 1, green: 0, blue: 0 },
    { name: "green", red: 0, green: 1, blue: 0 },
    { name: "blue", red: 0, green: 0, blue: 1 },
];

interface ExampleValues {
    flag: boolean;
    text: string;
    radio: string;
    dropdown: string;
    color: Color;
    list: string[];
    async: Name[];
    alternative: false | string;
    error: string;
}

@customElement('example-dialog')
class ExampleDialog extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #dlg: DialogState<ExampleValues> | null = null;
    #setResult: (values: ExampleValues) => void;
    #countAsyncValidation: () => void;

    constructor() {
        super();
        this.#setResult = () => {};
        this.#countAsyncValidation = () => {};
    }

    setCallbacks(setResult: (values: ExampleValues) => void, countAsyncValidation: () => void) {
        this.#setResult = setResult;
        this.#countAsyncValidation = countAsyncValidation;
    }

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();

        const init: ExampleValues = {
            flag: false,
            text: "",
            radio: "one",
            dropdown: "one",
            color: colors[0],
            list: [],
            async: [],
            alternative: false,
            error: "none",
        };

        const validate = (dlg: DialogState<ExampleValues>) => {
            if (dlg.values.flag) {
                dlg.field("text").validate(v => {
                    if (!v)
                        return "Text can not be empty";
                });
            }
            dlg.field("list").forEach(v => {
                v.validate(vv => {
                    if (vv == ".")
                        return "No dots";
                });
            });
            dlg.field("async").forEach(v => validate_Name(v, this.#countAsyncValidation));
        };

        this.#dlg = createDialogState(init, validate);
        this.#dlg.addEventListener("changed", () => this.requestUpdate());
    }

    override render() {
        const dlg = this.#dlg;
        if (!dlg) return nothing;

        const apply = async (values: ExampleValues) => {
            this.#setResult(values);

            if (values.error == "custom") {
                throw new DialogError("This is a failure", html`<code>1234-567-98A</code>`);
            } else if (values.error == "from") {
                const err = new Error("no such file or scraper");
                throw DialogError.fromError("Tool not found", err);
            } else if (values.error == "from-random") {
                const err = [1, 2, 3, 4];
                throw DialogError.fromError("Too random", err);
            } else if (values.error == "message") {
                throw { message: "segmentation fault" };
            } else if (values.error == "spawn") {
                await cockpit.spawn(["ls", "--no-such-option"], { err: "message" });
            } else if (values.error == "random") {
                throw [1, 2, 3, 4];
            }
        };

        const update_color = (color: Color) => {
            dlg.field("text").set(color.name);
        };

        return html`
            <pf-v6-modal id="dialog" position="top" variant="medium" open
                         @close=${() => this.dialogs.close()}>
                <span slot="header">Demo</span>
                <div>
                    ${DialogErrorMessage(dlg)}
                    <form class="pf-v6-c-form pf-m-horizontal">
                        ${DialogCheckbox(dlg.field("flag"), "Enable text", { field_label: "Checkbox" })}
                        ${DialogTextInput(dlg.field("text"), {
                            label: "Text",
                            excuse: !dlg.values.flag && "Disabled",
                            explanation: "Explanation",
                            warning: dlg.values.text == "warn" ? "Warning" : null,
                        })}
                        ${DialogRadioSelect(dlg.field("radio"), [
                            { value: "one", label: "Eins", explanation: "One explanation" },
                            { value: "two", label: "Zwei", explanation: "Two explanation", excuse: "disabled" },
                            { value: "three", label: "Drei" },
                        ], { label: "Radio" })}
                        ${DialogDropdownSelect(dlg.field("dropdown"), [
                            { value: "one", label: "Eins" },
                            { value: "two", label: "Zwei" },
                            { value: "three", label: "Drei" },
                        ], {
                            label: "Dropdown",
                            warning: dlg.field("dropdown").get() == "two" ? "There is a discount if you buy three." : null,
                        })}
                        ${DialogDropdownSelectObject(dlg.field("color", update_color), colors, {
                            label: "DropdownObject",
                            option_label: (c: Color) => c.name,
                        })}
                        ${StringList(dlg.field("list"), "List")}
                        ${NameList(dlg.field("async"), "Async")}
                        ${OptionalTextInputTemplate("Alternative", "Custom value", dlg.field("alternative"))}
                        ${DialogDropdownSelectObject(dlg.field("error"), ["none", "custom", "from", "from-random", "message", "spawn", "random"], {
                            label: "Error",
                            warning: dlg.field("error").get() != "none" ? "There will be an error" : null,
                        })}
                    </form>
                </div>
                ${DialogActionButton(dlg, apply, "Apply", () => this.dialogs.close())}
                ${DialogCancelButton(dlg, () => this.dialogs.close())}
            </pf-v6-modal>`;
    }
}

@customElement('example-button')
class ExampleButton extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #values: ExampleValues | null = null;
    @state() accessor #asyncValidationsBase = 0;
    @state() accessor #asyncValidations = 0;

    override createRenderRoot() {
        return this;
    }

    #open() {
        this.#asyncValidationsBase = this.#asyncValidations;
        const dlgEl = document.createElement('example-dialog') as ExampleDialog;
        dlgEl.setCallbacks(
            (values: ExampleValues) => { this.#values = values },
            () => { this.#asyncValidations++ }
        );
        this.dialogs.show(html`${dlgEl}`);
    }

    override render() {
        const values = this.#values;

        const entry = (id: string, val: string) => html`
            <div class="pf-v6-c-description-list__group">
                <dt class="pf-v6-c-description-list__term">${id}</dt>
                <dd class="pf-v6-c-description-list__description" id=${id}>${val}</dd>
            </div>`;

        return html`
            <button class="pf-v6-c-button pf-m-primary" id="open" @click=${() => this.#open()}>
                Open dialog
            </button>
            ${values
                ? html`
                    <dl class="pf-v6-c-description-list pf-m-horizontal">
                        ${entry("flag", String(values.flag))}
                        ${values.flag ? entry("text", values.text) : ''}
                        ${entry("radio", values.radio)}
                        ${entry("dropdown", values.dropdown)}
                        ${entry("color", values.color.red + "/" + values.color.green + "/" + values.color.blue)}
                        ${entry("list", values.list.join("/"))}
                        ${entry("async", values.async.map(n => n.name + ":" + String(n._length_cache[n.name])).join("/"))}
                        ${entry("asyncVals", String(this.#asyncValidations - this.#asyncValidationsBase))}
                        ${entry("alternative", JSON.stringify(values.alternative))}
                    </dl>`
                : ''}`;
    }
}

interface ExampleWithInitFuncValues {
    text: string;
}

@customElement('example-dialog-with-init-func')
class ExampleDialogWithInitFunc extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #dlg: DialogState<ExampleWithInitFuncValues> | null = null;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();

        this.#dlg = createDialogState<ExampleWithInitFuncValues>(
            () => ({ text: "foo" })
        );
        this.#dlg.addEventListener("changed", () => this.requestUpdate());
    }

    override render() {
        const dlg = this.#dlg;
        if (!dlg) return nothing;

        return html`
            <pf-v6-modal id="dialog" position="top" variant="medium" open
                         @close=${() => this.dialogs.close()}>
                <span slot="header">Demo</span>
                <div>
                    ${DialogErrorMessage(dlg)}
                    <form class="pf-v6-c-form pf-m-horizontal">
                        ${DialogTextInput(dlg.field("text"), { label: "Text" })}
                    </form>
                </div>
                ${DialogCancelButton(dlg, () => this.dialogs.close())}
            </pf-v6-modal>`;
    }
}

interface AsyncExampleValues {
    text: string;
}

@customElement('async-example-dialog')
class AsyncExampleDialog extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #dlg: DialogState<AsyncExampleValues> | DialogError | null = null;

    throwError = 0;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#initAsync();
    }

    async #initAsync() {
        try {
            const validate = (dlg: DialogState<AsyncExampleValues>) => {
                dlg.field("text").validate_async(0, async () => {
                    throw Error("upps");
                });
            };

            this.#dlg = await createDialogState_async<AsyncExampleValues>(async () => {
                if (this.throwError == 1)
                    throw new Error("can't get the thing");
                else if (this.throwError == 2)
                    throw new DialogError("Getting the thing failed", html`<i>can't get it</i>`);

                await async_sleep(500);
                return { text: "" };
            }, validate);
            this.#dlg.addEventListener("changed", () => this.requestUpdate());
        } catch (ex) {
            if (ex instanceof DialogError)
                this.#dlg = ex;
            else
                this.#dlg = DialogError.fromError("Initialization failed", ex);
        }
    }

    override render() {
        const dlg = this.#dlg;

        const apply = async () => {
            await async_sleep(1000);
            this.dialogs.close();
        };

        const update_top = (values: AsyncExampleValues) => {
            console.log("TOP", JSON.stringify(values));
        };

        let body: TemplateResult | typeof nothing;
        if (!dlg) {
            body = html`
                <div class="pf-v6-l-bullseye">
                    <span class="pf-v6-c-spinner" role="progressbar">
                        <span class="pf-v6-c-spinner__clipper"></span>
                        <span class="pf-v6-c-spinner__lead-ball"></span>
                        <span class="pf-v6-c-spinner__tail-ball"></span>
                    </span>
                </div>`;
        } else if (dlg instanceof DialogError) {
            body = nothing;
        } else if (dlg instanceof DialogState) {
            const vals = dlg.top(update_top);
            body = html`
                <form class="pf-v6-c-form pf-m-horizontal">
                    ${DialogTextInput(vals.sub("text"), { label: "Text" })}
                </form>`;
        } else {
            body = nothing;
        }

        return html`
            <pf-v6-modal id="dialog" position="top" variant="medium" open
                         @close=${() => this.dialogs.close()}>
                <span slot="header">Async Demo</span>
                <div>
                    ${DialogErrorMessage(dlg)}
                    ${body}
                </div>
                ${DialogActionButton(dlg as any, apply, "Apply")}
                ${DialogCancelButton(dlg as any, () => this.dialogs.close())}
            </pf-v6-modal>`;
    }
}

@customElement('simple-example-buttons')
class SimpleExampleButtons extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <button class="pf-v6-c-button pf-m-primary" id="open-with-func"
                    @click=${() => this.dialogs.show(html`<example-dialog-with-init-func></example-dialog-with-init-func>`)}>
                Open init-func dialog
            </button>
            <button class="pf-v6-c-button pf-m-primary" id="open-async"
                    @click=${() => this.dialogs.show(html`<async-example-dialog></async-example-dialog>`)}>
                Open async dialog
            </button>
            <button class="pf-v6-c-button pf-m-primary" id="open-error"
                    @click=${() => {
                        const el = document.createElement('async-example-dialog') as AsyncExampleDialog;
                        el.throwError = 1;
                        this.dialogs.show(html`${el}`);
                    }}>
                Open Error dialog
            </button>
            <button class="pf-v6-c-button pf-m-primary" id="open-dialog-error"
                    @click=${() => {
                        const el = document.createElement('async-example-dialog') as AsyncExampleDialog;
                        el.throwError = 2;
                        this.dialogs.show(html`${el}`);
                    }}>
                Open DialogError dialog
            </button>`;
    }
}

(window as any).debugging = "dialog";

declare global {
    interface HTMLElementTagNameMap {
        'example-dialog': ExampleDialog;
        'example-button': ExampleButton;
        'example-dialog-with-init-func': ExampleDialogWithInitFunc;
        'async-example-dialog': AsyncExampleDialog;
        'simple-example-buttons': SimpleExampleButtons;
    }
}
