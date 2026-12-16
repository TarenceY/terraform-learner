// Both pages ("Your Terraform" and "Examples") are filled in from one
// template, page.html, so they can't drift apart.

const FILL = {
  live: {
    TITLE_PREFIX: "",
    MODE: "live",
    HERE_MAIN: ' class="here"',
    HERE_EXAMPLES: "",
    EDITOR_LABEL: "Terraform",
    EXAMPLES_SELECT: "",
  },
  examples: {
    TITLE_PREFIX: "Examples: ",
    MODE: "examples",
    HERE_MAIN: "",
    HERE_EXAMPLES: ' class="here"',
    EDITOR_LABEL: "Example",
    EXAMPLES_SELECT: '<select id="examples" aria-label="Example"></select>',
  },
};

// `version` stamps the stylesheet and script links (see stamp.mjs).
export function renderPage(template, mode, version = "dev") {
  const values = FILL[mode] && { ...FILL[mode], VERSION: version };
  if (!values) throw new Error(`unknown page mode: ${mode}`);
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (match, key) => {
    if (!(key in values)) throw new Error(`page.html has an unknown placeholder ${match}`);
    return values[key];
  });
}
