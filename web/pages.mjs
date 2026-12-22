// The pages are filled in from templates: Learn, Examples and Your Terraform from
// page.html, Home from home.html.

// `version` stamps the stylesheet and script links (see stamp.mjs); `values`
// fills the template's other placeholders, such as Home's {{MAP}}.
export function renderPage(template, version = "dev", values = {}) {
  const all = { ...values, VERSION: version };
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (match, key) => {
    if (!(key in all)) throw new Error(`the page has an unknown placeholder ${match}`);
    return all[key];
  });
}

const NAV = [
  ["home", "index.html", "Home"],
  ["learn", "learn.html", "Learn"],
  ["examples", "examples.html", "Examples"],
  ["yours", "explore.html", "Your Terraform"],
];

// The header's links; the page you are on is marked.
export function navHtml(here) {
  const links = NAV.map(([key, href, label]) =>
    key === here ? `<a href="${href}" class="here" aria-current="page">${label}</a>` : `<a href="${href}">${label}</a>`);
  return `<nav aria-label="Sections">\n      ${links.join("\n      ")}\n    </nav>`;
}

// The example picker, one option per example name.
export function pickerHtml(examples) {
  const options = examples.map((name) => `<option value="${name}">${name}</option>`);
  return `<select id="source-pick" class="source-pick" aria-label="Example to show">\n      ${options.join("\n      ")}\n    </select>`;
}

// What Your Terraform shows over an empty map. Only that page has it.
const START_CARD = `<div id="start-card" class="start-card" hidden>
        <h2>Your Terraform</h2>
        <p>New here? See how CloudVane reads a network in the examples.</p>
        <p><a class="button" href="examples.html">Open examples →</a></p>
        <p>Then try your own: paste or type your Terraform into the editor on the left.</p>
        <p>Or bring a whole project: <button type="button" id="import-folder" class="button">Import folder</button></p>
      </div>`;

// Your Terraform's tools row (under the code) has Import folder and + File; Import folder shares the hidden picker with the starting card's button.
const TOOLS_ROW = `<div id="editor-tools" class="editor-tools">
        <button type="button" id="import-folder-bar" class="import-folder">Import folder</button>
        <button type="button" id="add-file-bar" class="add-file">+ File</button>
        <input type="file" id="import-input" webkitdirectory multiple hidden>
      </div>`;

// The three pages with a map, from page.html: Learn, Your Terraform (explore.html) and Examples.
export function explorerPages(template, version, examples) {
  return {
    "learn.html": renderPage(template, version, {
      PAGE: "learn", TITLE: "Learn · CloudVane: see where your traffic stops",
      NAV: navHtml("learn"), PICKER: "", START_CARD: "", TOOLS: "",
      LESSON: '<section id="lesson" class="lesson" aria-label="Lesson"></section>',
    }),
    "explore.html": renderPage(template, version, {
      PAGE: "yours", TITLE: "Your Terraform · CloudVane: see where your traffic stops",
      NAV: navHtml("yours"), PICKER: "", START_CARD, TOOLS: TOOLS_ROW, LESSON: "",
    }),
    "examples.html": renderPage(template, version, {
      PAGE: "examples", TITLE: "Examples · CloudVane: see where your traffic stops",
      NAV: navHtml("examples"), PICKER: pickerHtml(examples), START_CARD: "", TOOLS: "", LESSON: "",
    }),
  };
}
