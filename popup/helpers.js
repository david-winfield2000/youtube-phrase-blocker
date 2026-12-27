"use strict";

const storage = browser.storage.local;
const $ = (id) => document.getElementById(id);
const $$ = (selector) => document.querySelectorAll(selector);

function make(tag, text, properties = {}) {
  return Object.assign(document.createElement(tag), { textContent: text }, properties);
}
