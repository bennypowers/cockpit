/*
 * Copyright (C) 2016 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html } from "lit";
import 'cockpit-dark-theme'; // once per page

import '../lib/page.scss';
import "../../node_modules/@patternfly/patternfly/components/Page/page.css";

import { show_modal_dialog } from "cockpit-components-dialog.ts";

import "./react-demo-dialog.ts";
import { showCardsDemo } from "./react-demo-cards.ts";
import { showUploadDemo } from "./react-demo-file-upload.ts";
import { showFileAcDemo, showFileAcDemoPreselected } from "./react-demo-file-autocomplete.ts";
import { showTypeaheadDemo } from "./react-demo-typeahead.ts";
import { showMultiTypeaheadDemo } from "./react-demo-multi-typeahead.ts";

/* -----------------------------------------------------------------------------
  Modal Dialog
  -----------------------------------------------------------------------------
 */

let lastAction = "";

const onDialogStandardClicked = function(mode: string, progress_cb: (msg: string, cancel?: (() => void) | null) => void) {
    lastAction = mode;
    let myResolve: (value?: unknown) => void;
    let myReject: (reason?: unknown) => void;
    const promise = new Promise((resolve, reject) => {
        myResolve = resolve;
        myReject = reject;
    });

    cockpit.assert(myResolve! !== undefined);
    cockpit.assert(myReject! !== undefined);

    progress_cb("Starting something long");
    if (mode == 'steps') {
        const cancel = function() {
            window.clearTimeout(interval);
            progress_cb("Canceling");
            window.setTimeout(function() {
                myReject("Action canceled");
            }, 1000);
        };
        let count = 0;
        const interval = window.setInterval(function() {
            count += 1;
            progress_cb("Step " + count, cancel);
        }, 500);
        window.setTimeout(function() {
            window.clearTimeout(interval);
            myResolve();
        }, 5000);
    } else if (mode == 'reject') {
        myReject("Some error occurred");
    } else {
        myResolve();
    }
    return promise;
};

const onDialogDone = function(success: boolean) {
    const result = success ? "successful" : "Canceled";
    const action = success ? lastAction : "no action";
    document.getElementById("demo-dialog-result")!.textContent = "Dialog closed: " + result + "(" + action + ")";
};

const onStandardDemoClicked = (staticError: string | null) => {
    const dialogProps = {
        title: "This shouldn't be seen",
        body: html`<pattern-dialog-body></pattern-dialog-body>`,
        static_error: staticError ?? undefined,
    };
    // also test modifying properties in subsequent render calls
    const footerProps = {
        actions: [
            {
                clicked: onDialogStandardClicked.bind(null, 'standard action'),
                caption: "OK",
                style: 'primary',
            },
            {
                clicked: onDialogStandardClicked.bind(null, 'dangerous action'),
                caption: "Danger",
                style: 'danger',
            },
            {
                clicked: onDialogStandardClicked.bind(null, 'steps'),
                caption: "Wait",
            },
        ],
        dialog_done: onDialogDone,
    };
    const dialogObj = show_modal_dialog(dialogProps, footerProps);
    // if this failed, exit (trying to create a nested dialog)
    if (!dialogObj)
        return;
    footerProps.actions.push(
        {
            clicked: onDialogStandardClicked.bind(null, 'reject'),
            caption: "Error",
            style: 'primary',
        });
    dialogObj.setFooterProps(footerProps);
    dialogProps.title = "Example React Dialog";
    dialogObj.setProps(dialogProps);
};

document.addEventListener("DOMContentLoaded", function() {
    document.getElementById('demo-show-dialog')!.addEventListener("click", () => onStandardDemoClicked(null), false);
    document.getElementById('demo-show-error-dialog')!.addEventListener("click", () => onStandardDemoClicked('Some static error'), false);

    /* -----------------------------------------------------------------------------
      Listing Pattern
      -----------------------------------------------------------------------------
     */
    // File autocomplete
    showFileAcDemo(document.getElementById('demo-file-ac')!);
    showFileAcDemoPreselected(document.getElementById('demo-file-ac-preselected')!);

    // Plain typeahead select with headers and dividers
    showTypeaheadDemo(document.getElementById('demo-typeahead')!);

    // Multi typeahead
    showMultiTypeaheadDemo(document.getElementById('demo-multi-typeahead')!);

    // Cards
    showCardsDemo(document.getElementById('demo-cards')!);

    // Upload
    showUploadDemo(document.getElementById('demo-upload')!);
});
