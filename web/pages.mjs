// The pages are filled in from templates: Explore from page.html, Home from
// home.html. The old examples address becomes a small redirect page.

// `version` stamps the stylesheet and script links (see stamp.mjs); `values`
// fills the template's other placeholders, such as Home's {{MAP}}.
export function renderPage(template, version = "dev", values = {}) {
  const all = { ...values, VERSION: version };
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (match, key) => {
    if (!(key in all)) throw new Error(`the page has an unknown placeholder ${match}`);
    return all[key];
  });
}

function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// A page that sends the browser on to `target` at once, with a link for the
// rare browser that doesn't follow the refresh. No script.
export function redirectPage(target, title) {
  const url = escapeHtml(target);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="refresh" content="0; url=${url}">
  <title>${escapeHtml(title)}</title>
</head>
<body>
  <p>CloudVane has moved to a single page: <a href="${url}">open the explorer</a>.</p>
</body>
</html>
`;
}
