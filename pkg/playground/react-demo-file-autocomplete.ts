/*
 * Copyright (C) 2017 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import "cockpit-components-file-autocomplete.ts";

export function showFileAcDemo(rootElement: HTMLElement) {
    rootElement.innerHTML = '<cockpit-file-autocomplete id="file-autocomplete-widget"></cockpit-file-autocomplete>';
}

export function showFileAcDemoPreselected(rootElement: HTMLElement) {
    rootElement.innerHTML = '<cockpit-file-autocomplete id="file-autocomplete-widget-preselected" value="/home/admin/newdir/file1"></cockpit-file-autocomplete>';
}
